import { isPostableObject } from "chat";
import type { Adapter } from "chat";

import type {
  Audience,
  DeliveryStatus,
  DigestEntry,
  Post,
  Route,
} from "./contracts.js";
import { channelOf } from "./definitions.js";
import { digestWindow } from "./digests.js";
import { change } from "./runtime.js";
import type { Changes, Context } from "./runtime.js";
import { encode, integer, key, lookup, sql } from "./values.js";

interface Batch {
  id: string;
  group_id: string | null;
  digest_minutes: number | null;
  closes_at: number | string;
  attempts: number;
}

interface Member {
  id: string;
  channel: string;
  thread_id: string;
  owner_id: string;
  audience: Audience["kind"];
  locale: string;
  type_id: string;
  event_id: string;
  payload: string;
}

export interface DispatchReport {
  batchId: string;
  status: DeliveryStatus;
  attempts: number;
  /** Available to this invocation only. Provider exceptions are never persisted. */
  error?: unknown;
}

interface Work {
  channel: string;
  batch: Batch;
  attemptId: string;
  post: Post;
  route: Route;
  adapter: Adapter;
}

const warnPushDigest = async (
  { pushDigestWarnings }: Context,
  { adapter, batch, channel, route }: Work
) => {
  if (!pushDigestWarnings || batch.digest_minutes === null) {
    return;
  }

  try {
    if (!("deliveryKind" in adapter) || adapter.deliveryKind !== "push") {
      return;
    }

    const identity = encode([channel, route.adapter]);

    if (pushDigestWarnings.seen.has(identity)) {
      return;
    }

    pushDigestWarnings.seen.add(identity);
    await pushDigestWarnings.report(
      `Scheduled summaries are not recommended for push channel "${channel}" (adapter "${route.adapter}"). Prefer email or chat, and replace push cards with a collapse key instead.`
    );
  } catch {
    // A diagnostic failure must never prevent an already reserved delivery.
  }
};

const nextBatch = async (ctx: Context) => {
  const now = ctx.now();

  const [batch] = await ctx.db.query<Batch>(
    `SELECT b.id, b.group_id, b.attempts, b.digest_minutes, b.closes_at FROM nt_batches b
     WHERE b.tenant = ? AND b.status = 'pending' AND b.due_at <= ?
       AND NOT EXISTS (
         SELECT 1 FROM nt_batches other WHERE other.tenant = b.tenant AND other.series = b.series
           AND (other.status = 'sending' OR (other.status = 'accepted' AND other.updated_at + b.interval_ms > ?)))
     ORDER BY b.due_at, b.closes_at, b.id LIMIT 1`,
    [ctx.tenant, now, now]
  );

  return batch;
};

const members = ({ db, tenant }: Context, id: string) =>
  db.query<Member>(
    `SELECT d.id,d.channel,d.thread_id,i.owner_id,i.audience,i.locale,e.type_id,e.event_id,e.payload
   FROM nt_deliveries d JOIN nt_items i ON i.tenant = d.tenant AND i.id = d.item_id
   JOIN nt_events e ON i.tenant = e.tenant AND e.event_id = i.event_id
   WHERE d.tenant = ? AND d.batch_id = ? AND d.cancelled IS NULL
   ORDER BY e.created_at, e.event_id, d.id`,
    [tenant, id]
  );

const render = async (
  ctx: Context,
  batch: Batch,
  statements: Changes,
  rows: Member[]
) => {
  const [first] = rows;

  if (!first) {
    return null;
  }

  // SAFETY: this JSON comes from a validated, normalized route in enqueue.
  const route = JSON.parse(first.thread_id) as Route;
  const target = { kind: first.audience, id: first.owner_id };
  const { locale, channel } = first;
  const common = { tenant: ctx.tenant, locale, target, channel, route };
  const entries: DigestEntry[] = [];

  for (const row of rows) {
    const definition = channelOf(
      lookup(ctx.types, row.type_id, "notification type"),
      channel
    );

    const identity = {
      deliveryId: row.id,
      type: row.type_id,
      eventId: row.event_id,
    };

    // oxlint-disable-next-line no-await-in-loop -- Keep application callbacks and digest entries in event order.
    const post = await definition.render({
      ...common,
      ...identity,
      data: row.payload,
    });

    if (post === null) {
      statements.push(
        sql(
          "UPDATE nt_deliveries SET cancelled = 'vetoed' WHERE tenant = ? AND id = ?",
          ctx.tenant,
          row.id
        )
      );
    } else {
      entries.push({ ...identity, post });
    }
  }

  if (!entries.length) {
    return null;
  }

  const summary = { ...common, batchId: batch.id, entries };
  let post: Post | null | undefined = entries[0]?.post;

  if (batch.digest_minutes !== null) {
    const policy = lookup(ctx.digests, channel, "digest channel");
    post = await policy.render({
      ...summary,
      ...digestWindow(batch.digest_minutes, batch.closes_at),
    });
  } else if (batch.group_id) {
    post = await lookup(ctx.groups, batch.group_id, "delivery group").render(
      summary
    );
  }

  if (post === null || post === undefined) {
    return null;
  }

  const adapter = ctx.chat.getAdapter(route.adapter);

  if (!adapter) {
    throw new Error(`Missing Chat SDK adapter: ${route.adapter}`);
  }

  return { post, adapter, route, channel };
};

type Claim = Work | DispatchReport | undefined;

const finishWithoutPost = (
  ctx: Context,
  batch: Batch,
  statements: Changes,
  status: "failed" | "cancelled",
  error?: DispatchReport["error"]
) => {
  statements.push(
    sql(
      "UPDATE nt_batches SET status = ?, updated_at = ? WHERE tenant = ? AND id = ?",
      status,
      ctx.now(),
      ctx.tenant,
      batch.id
    )
  );

  return { batchId: batch.id, status, attempts: batch.attempts, error };
};

const reserve = (ctx: Context) =>
  change<Claim>(ctx, async (statements) => {
    const batch = await nextBatch(ctx);

    if (!batch) {
      return;
    }

    const rows = await members(ctx, batch.id);

    try {
      const prepared = await render(ctx, batch, statements, rows);

      if (!prepared) {
        return finishWithoutPost(ctx, batch, statements, "cancelled");
      }

      const attemptId = crypto.randomUUID();
      statements.push(
        sql(
          `UPDATE nt_batches SET status = 'sending', attempts = attempts + 1, attempt_id = ?, updated_at = ?
       WHERE tenant = ? AND id = ?`,
          attemptId,
          ctx.now(),
          ctx.tenant,
          batch.id
        )
      );

      return { batch, attemptId, ...prepared };
    } catch (error) {
      return finishWithoutPost(ctx, batch, statements, "failed", error);
    }
  });

const send = async ({ adapter, route, post }: Work) => {
  const { threadId } = route;

  if (!isPostableObject(post)) {
    const message = await adapter.postMessage(threadId, post);

    return { id: message.id };
  }

  if (!adapter.postObject || !post.isSupported(adapter)) {
    const message = await adapter.postMessage(threadId, post.getFallbackText());

    return { id: message.id };
  }

  const { id } = await adapter.postObject(
    threadId,
    post.kind,
    post.getPostData()
  );

  try {
    post.onPosted({ adapter, messageId: id, threadId });

    return { id };
  } catch (error) {
    // A client-side hook cannot undo the adapter's acceptance.
    return { id, error };
  }
};

const classify = (ctx: Context, work: Work, error: DispatchReport["error"]) => {
  try {
    const verdict = ctx.classifyError?.(error, work.route);

    if (verdict === "permanent") {
      return "failed";
    }

    if (verdict === "transient") {
      return work.batch.attempts + 1 < ctx.maxAttempts ? "pending" : "failed";
    }
  } catch {
    return "unknown";
  }

  return "unknown";
};

interface Result {
  status: "accepted" | "failed" | "pending" | "unknown";
  messageId?: string;
  error?: unknown;
}

const deliver: (ctx: Context, work: Work) => Promise<Result> = async (
  ctx,
  work
) => {
  try {
    const message = await send(work);

    return { status: "accepted", messageId: message.id, error: message.error };
  } catch (error) {
    return { status: classify(ctx, work, error), error };
  }
};

const complete = (ctx: Context, work: Work, result: Result) =>
  change<DispatchReport>(ctx, async (statements) => {
    const { tenant } = ctx;
    const { id, attempts } = work.batch;

    const [current] = await ctx.db.query<{
      status: DeliveryStatus;
      attempt_id: string;
    }>("SELECT status,attempt_id FROM nt_batches WHERE tenant = ? AND id = ?", [
      tenant,
      id,
    ]);

    if (
      !current ||
      current.attempt_id !== work.attemptId ||
      current.status !== "sending"
    ) {
      return {
        batchId: id,
        attempts: attempts + 1,
        status: current?.status ?? "unknown",
      };
    }

    const now = ctx.now();
    let status: DeliveryStatus = result.status;

    if (status === "pending") {
      const [active] = await ctx.db.query(
        "SELECT id FROM nt_deliveries WHERE tenant = ? AND batch_id = ? AND cancelled IS NULL AND stop_retry IS NULL LIMIT 1",
        [tenant, id]
      );

      if (!active) {
        status = "cancelled";
      }

      statements.push(
        sql(
          "UPDATE nt_deliveries SET cancelled = stop_retry WHERE tenant = ? AND batch_id = ? AND stop_retry IS NOT NULL",
          tenant,
          id
        )
      );
    }

    const delay = Math.min(ctx.retryDelayMs * 2 ** attempts, 86_400_000);
    statements.push(
      sql(
        `UPDATE nt_batches SET status = ?, message_id = ?, updated_at = ?,
       due_at = CASE WHEN ? = 1 THEN ? ELSE due_at END
     WHERE tenant = ? AND id = ?`,
        status,
        result.messageId ?? null,
        now,
        Number(status === "pending"),
        now + delay,
        tenant,
        id
      )
    );

    return {
      batchId: id,
      attempts: attempts + 1,
      status,
      error: result.error,
    };
  });

const expireClaims = (ctx: Context) =>
  change(ctx, async (statements) => {
    const now = ctx.now();
    const cutoff = now - ctx.sendingTimeoutMs;

    const [stale] = await ctx.db.query(
      "SELECT id FROM nt_batches WHERE tenant = ? AND status = 'sending' AND updated_at <= ? LIMIT 1",
      [ctx.tenant, cutoff]
    );

    if (stale) {
      statements.push(
        sql(
          "UPDATE nt_batches SET status = 'unknown', updated_at = ? WHERE tenant = ? AND status = 'sending' AND updated_at <= ?",
          now,
          ctx.tenant,
          cutoff
        )
      );
    }
  });

export const dispatchDue = async (ctx: Context, limit = 25) => {
  integer(limit, "dispatch limit", 1, 500);
  await expireClaims(ctx);
  const reports: DispatchReport[] = [];

  while (reports.length < limit) {
    // oxlint-disable-next-line no-await-in-loop -- Reserve one batch immediately before its external side effect.
    const claim = await reserve(ctx);

    if (!claim) {
      break;
    }

    if ("attemptId" in claim) {
      void warnPushDigest(ctx, claim);
      // oxlint-disable-next-line no-await-in-loop -- Never replay this send during a database retry.
      const result = await deliver(ctx, claim);
      // oxlint-disable-next-line no-await-in-loop -- Commit the outcome before reserving another batch in this series.
      reports.push(await complete(ctx, claim, result));
    } else {
      reports.push(claim);
    }
  }

  return reports;
};

export type Confirmation =
  | { status: "accepted"; messageId?: string }
  | { status: "failed" };

export const confirmOutcome = (
  ctx: Context,
  batchId: string,
  result: Confirmation
) =>
  change(ctx, async (statements) => {
    const [row] = await ctx.db.query<{ status: DeliveryStatus }>(
      "SELECT status FROM nt_batches WHERE tenant = ? AND id = ?",
      [ctx.tenant, key(batchId)]
    );

    if (
      row?.status !== "unknown" ||
      !["accepted", "failed"].includes(result.status)
    ) {
      throw new Error(
        "Only an unknown outcome can be confirmed as accepted or failed"
      );
    }

    const id = result.status === "accepted" ? result.messageId : null;
    statements.push(
      sql(
        "UPDATE nt_batches SET status = ?, message_id = ?, updated_at = ? WHERE tenant = ? AND id = ?",
        result.status,
        id ?? null,
        ctx.now(),
        ctx.tenant,
        batchId
      )
    );
  });
