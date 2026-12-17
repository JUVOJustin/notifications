import { compileCatalog } from "./catalog.js";
import type { ChatPort, Options } from "./contracts.js";
import { registry } from "./definitions.js";
import { compileDigests } from "./digests.js";
import type { Database, Statement, SqlValue } from "./storage.js";
import { integer, key, sql } from "./values.js";

export const configure = (chat: ChatPort, options: Options) => {
  const { db, types, groups = [], now = Date.now } = options;

  const declared = registry(types, groups);

  return {
    chat,
    db,
    ...declared,
    digests: compileDigests(declared.types, options.digests ?? []),
    catalog: compileCatalog(declared.types, options.catalog),
    now: () => integer(now(), "clock"),
    defaultLocale: key(options.defaultLocale ?? "en", "default locale"),
    maxAttempts: integer(options.maxAttempts ?? 3, "maximum attempts", 1, 20),
    retryDelayMs: integer(options.retryDelayMs ?? 30_000, "retry delay", 1),
    sendingTimeoutMs: integer(
      options.sendingTimeoutMs ?? 300_000,
      "sending timeout",
      1
    ),
    classifyError: options.classifyError,
    onFeedback: options.onFeedback,
    pushDigestWarnings: options.onPushDigestWarning
      ? { seen: new Set<string>(), report: options.onPushDigestWarning }
      : undefined,
  };
};

export type Context = ReturnType<typeof configure> & { tenant: string };

export interface Scope {
  db: Database;
  tenant: string;
}

const revision = async ({ db, tenant }: Scope) => {
  const [row] = await db.query<{ revision: number | string }>(
    "SELECT revision FROM nt_versions WHERE tenant = ?",
    [tenant]
  );

  return integer(Number(row?.revision ?? 0), "tenant revision");
};

const claim = (tenant: string, current: number) =>
  sql(
    `INSERT INTO nt_versions (tenant, revision, valid) VALUES (?, 1, 1)
   ON CONFLICT (tenant) DO UPDATE SET revision = nt_versions.revision + 1,
   valid = CASE WHEN nt_versions.revision = ? THEN 1 ELSE 0 END`,
    tenant,
    current
  );

export type Changes = Statement[];

/** Optimistic reads followed by an atomic batch also work on D1, which cannot hold an interactive transaction. */
export const change = async <T>(
  scope: Scope,
  plan: (statements: Changes) => Promise<T>
) => {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    // oxlint-disable-next-line no-await-in-loop -- A conflicting writer requires a new snapshot.
    const current = await revision(scope);
    const statements: Changes = [];
    // oxlint-disable-next-line no-await-in-loop -- Only retry after a confirmed rollback.
    const result = await plan(statements);

    if (!statements.length) {
      return result;
    }

    try {
      // oxlint-disable-next-line no-await-in-loop -- The named CHECK forces rollback of the entire batch.
      await scope.db.batch([claim(scope.tenant, current), ...statements]);

      return result;
    } catch (error) {
      if (!(
        error instanceof Error && error.message.includes("nt_revision_conflict")
      )) {
        throw error;
      }
    }
  }

  throw new Error(
    "Too many concurrent notification updates. Retry the operation."
  );
};

/** A send already in flight cannot be recalled. Block a later retry after a confirmed rejection. */
export const stopQueued = (
  ctx: Scope,
  reason: string,
  condition: string,
  ...params: SqlValue[]
) =>
  sql(
    `UPDATE nt_deliveries SET stop_retry = ?, cancelled = CASE
    WHEN batch_id IN (SELECT id FROM nt_batches WHERE tenant = ? AND status = 'pending') THEN ? ELSE NULL END
    WHERE tenant = ? AND cancelled IS NULL AND stop_retry IS NULL
      AND batch_id IN (SELECT id FROM nt_batches WHERE tenant = ? AND status IN ('pending', 'sending'))
      AND (${condition})`,
    reason,
    ctx.tenant,
    reason,
    ctx.tenant,
    ctx.tenant,
    ...params
  );

export const cancelEmpty = (scope: Context) =>
  sql(
    `UPDATE nt_batches SET status = 'cancelled', updated_at = ?
   WHERE tenant = ? AND status = 'pending'
   AND NOT EXISTS (SELECT 1 FROM nt_deliveries d WHERE d.tenant = nt_batches.tenant
     AND d.batch_id = nt_batches.id AND d.cancelled IS NULL)`,
    scope.now(),
    scope.tenant
  );
