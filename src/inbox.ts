import type { InboxContent } from "./contracts.js";
import { cancelEmpty, change, stopQueued } from "./runtime.js";
import type { Changes, Context } from "./runtime.js";
import type { SqlValue } from "./storage.js";
import { integer, key, lookup, sql } from "./values.js";

export interface Cursor {
  createdAt: number;
  id: string;
}

export interface ListOptions {
  before?: Cursor;
  limit?: number;
  unreadOnly?: boolean;
  /** Only items the person has neither seen nor read. */
  unseenOnly?: boolean;
  groupKey?: string;
  /** Only these registered notification types. An empty list adds no filter. */
  types?: readonly string[];
  /** Also list items the person dismissed. Retired items are never listed. */
  includeDismissed?: boolean;
}

export interface InboxItem extends Cursor {
  eventId: string;
  type: string;
  content: InboxContent;
  locale: string;
  groupKey: string | null;
  /** When the person first saw the item, for example in a list. Reading also sets it. */
  seenAt: number | null;
  readAt: number | null;
  resolvedAt: number | null;
  /** When the person hid the item. Its read and seen state stay as they were. */
  dismissedAt: number | null;
}

/** Retire the items of events or inbox groups, for example after their source was closed. */
export interface RetireOptions {
  eventIds?: readonly string[];
  groupKeys?: readonly string[];
  /** Retire only the personal items of these people. Omit to retire every item, shared ones included. */
  users?: readonly string[];
}

interface ItemRow {
  id: string;
  event_id: string;
  type_id: string;
  content: string;
  locale: string;
  group_key: string | null;
  created_at: number;
  seen_at: number | null;
  read_at: number | null;
  resolved_at: number | null;
  dismissed_at: number | null;
}

const timestamp = (value: number | null) =>
  value === null ? null : Number(value);

const mapItem = (row: ItemRow) =>
  ({
    id: row.id,
    eventId: row.event_id,
    type: row.type_id,
    locale: row.locale,
    groupKey: row.group_key,
    createdAt: Number(row.created_at),
    seenAt: timestamp(row.seen_at),
    readAt: timestamp(row.read_at),
    resolvedAt: timestamp(row.resolved_at),
    dismissedAt: timestamp(row.dismissed_at),
    // SAFETY: only the typed inbox renderer writes content.
    content: JSON.parse(row.content) as InboxContent,
  }) satisfies InboxItem;

const listed =
  "i.tenant = ? AND i.audience = 'user' AND i.owner_id = ? AND i.content IS NOT NULL AND i.retired_at IS NULL";

const visible = `${listed} AND i.dismissed_at IS NULL`;

/** D1 binds at most 100 values per statement. */
const CHUNK = 40;

const chunks = <T>(values: readonly T[]) => {
  const result: T[][] = [];

  for (let offset = 0; offset < values.length; offset += CHUNK) {
    result.push(values.slice(offset, offset + CHUNK));
  }

  return result;
};

const placeholders = (values: readonly unknown[]) =>
  values.map(() => "?").join(",");

const distinctKeys = (values: readonly string[], label: string) => [
  ...new Set(values.map((value) => key(value, label))),
];

const list = async (
  ctx: Context,
  user: string,
  {
    before,
    limit = 30,
    unreadOnly,
    unseenOnly,
    groupKey,
    types = [],
    includeDismissed,
  }: ListOptions = {}
) => {
  const { db, tenant } = ctx;
  const params: SqlValue[] = [tenant, user];
  const clauses = [includeDismissed ? listed : visible];

  if (unreadOnly) {
    clauses.push("i.read_at IS NULL");
  }

  if (unseenOnly) {
    clauses.push("i.seen_at IS NULL");
  }

  if (groupKey !== undefined) {
    clauses.push("i.group_key = ?");
    params.push(key(groupKey, "group"));
  }

  const typeIds = [...new Set(types)];

  if (typeIds.length) {
    for (const type of typeIds) {
      lookup(ctx.types, type, "notification type");
    }

    clauses.push(`e.type_id IN (${placeholders(typeIds)})`);
    params.push(...typeIds);
  }

  if (before) {
    clauses.push("(i.created_at < ? OR (i.created_at = ? AND i.id < ?))");
    params.push(
      integer(before.createdAt, "timestamp"),
      before.createdAt,
      key(before.id)
    );
  }

  params.push(integer(limit, "page size", 1, 100) + 1);

  const rows = await db.query<ItemRow>(
    `SELECT i.*, e.type_id FROM nt_items i JOIN nt_events e ON i.tenant = e.tenant AND i.event_id = e.event_id
     WHERE ${clauses.join(" AND ")} ORDER BY i.created_at DESC, i.id DESC LIMIT ?`,
    params
  );

  const items = rows.slice(0, limit).map(mapItem);
  const last = items.at(-1);

  return {
    items,
    next:
      rows.length > limit && last
        ? { id: last.id, createdAt: last.createdAt }
        : null,
  };
};

const groups = async ({ db, tenant }: Context, user: string, limit: number) => {
  const rows = await db.query<{
    group_key: string;
    total: number;
    unread: number;
    latest: number;
  }>(
    `SELECT i.group_key, COUNT(*) AS total,
        SUM(CASE WHEN i.read_at IS NULL THEN 1 ELSE 0 END) AS unread, MAX(i.created_at) AS latest
       FROM nt_items i WHERE ${visible} AND i.group_key IS NOT NULL
       GROUP BY i.group_key ORDER BY latest DESC, i.group_key LIMIT ?`,
    [tenant, user, integer(limit, "group limit", 1, 100)]
  );

  return rows.map((row) => ({
    key: row.group_key,
    total: Number(row.total),
    unread: Number(row.unread),
    latest: Number(row.latest),
  }));
};

type Signal = "seen" | "read" | "resolved" | "dismissed" | "restored";

interface SignalDefinition {
  set: string;
  unset: string;
  times: number;
  stops?: string;
}

/**
 * Each personal signal writes its time once and retries keep the first one. Reading also
 * marks an unseen item as seen. `stops` names the queued deliveries the signal stops.
 */
const signals = {
  seen: { set: "seen_at = ?", unset: "seen_at IS NULL", times: 1 },
  read: {
    set: "read_at = ?, seen_at = COALESCE(seen_at, ?)",
    unset: "read_at IS NULL",
    times: 2,
    stops: " AND unless_read = 1",
  },
  resolved: {
    set: "resolved_at = ?",
    unset: "resolved_at IS NULL",
    times: 1,
    stops: "",
  },
  dismissed: {
    set: "dismissed_at = ?",
    unset: "dismissed_at IS NULL",
    times: 1,
    stops: "",
  },
  restored: {
    set: "dismissed_at = NULL",
    unset: "dismissed_at IS NOT NULL",
    times: 0,
  },
} satisfies Record<Signal, SignalDefinition>;

const signal = (
  ctx: Context,
  user: string,
  ids: readonly string[],
  kind: Signal
) => {
  const { tenant } = ctx;
  const distinct = distinctKeys(ids, "ID");

  const definition: SignalDefinition = signals[kind];

  return change(ctx, (statements) => {
    const now = ctx.now();
    const times = Array.from({ length: definition.times }, () => now);

    for (const chunk of chunks(distinct)) {
      const where = `tenant = ? AND audience = 'user' AND owner_id = ? AND id IN (${placeholders(chunk)})`;
      statements.push(
        sql(
          `UPDATE nt_items SET ${definition.set} WHERE ${where} AND ${definition.unset}`,
          ...times,
          tenant,
          user,
          ...chunk
        )
      );

      if (definition.stops !== undefined) {
        statements.push(
          stopQueued(
            ctx,
            kind,
            `item_id IN (SELECT id FROM nt_items WHERE ${where})${definition.stops}`,
            tenant,
            user,
            ...chunk
          )
        );
      }
    }

    if (distinct.length && definition.stops !== undefined) {
      statements.push(cancelEmpty(ctx));
    }

    return Promise.resolve();
  });
};

const retireBy = (
  ctx: Context,
  statements: Changes,
  column: "event_id" | "group_key",
  values: readonly string[],
  users: readonly string[] | undefined
) => {
  const owners = users ? chunks(users) : [undefined];

  for (const chunk of chunks(values)) {
    for (const people of owners) {
      const audience = people
        ? ` AND audience = 'user' AND owner_id IN (${placeholders(people)})`
        : "";

      const where = `tenant = ? AND ${column} IN (${placeholders(chunk)})${audience} AND retired_at IS NULL`;
      const params = [ctx.tenant, ...chunk, ...(people ?? [])];

      // Stop deliveries first: the item update below removes the items from this condition.
      statements.push(
        stopQueued(
          ctx,
          "retired",
          `item_id IN (SELECT id FROM nt_items WHERE ${where})`,
          ...params
        ),
        sql(
          `UPDATE nt_items SET retired_at = ? WHERE ${where}`,
          ctx.now(),
          ...params
        )
      );
    }
  }
};

export const retire = (
  ctx: Context,
  { eventIds = [], groupKeys = [], users }: RetireOptions
) => {
  const events = distinctKeys(eventIds, "event ID");
  const keys = distinctKeys(groupKeys, "group");
  const people = users && distinctKeys(users, "user");

  if (!events.length && !keys.length) {
    throw new TypeError("Name at least one event ID or group to retire");
  }

  if (people?.length === 0) {
    throw new TypeError("Name at least one user or omit users");
  }

  return change(ctx, (statements) => {
    retireBy(ctx, statements, "event_id", events, people);
    retireBy(ctx, statements, "group_key", keys, people);
    statements.push(cancelEmpty(ctx));

    return Promise.resolve();
  });
};

const count = async (ctx: Context, user: string, condition: string) => {
  const [row] = await ctx.db.query<{ total: number }>(
    `SELECT COUNT(*) AS total FROM nt_items i WHERE ${visible} AND ${condition}`,
    [ctx.tenant, user]
  );

  return Number(row?.total ?? 0);
};

export const inbox = (ctx: Context, user: string) => {
  key(user, "user");

  return {
    list: (options?: ListOptions) => list(ctx, user, options),
    groups: (limit = 30) => groups(ctx, user, limit),
    unreadCount: () => count(ctx, user, "i.read_at IS NULL"),
    unseenCount: () => count(ctx, user, "i.seen_at IS NULL"),
    /** Seeing is weaker than reading: it stops no delivery. */
    markSeen: (ids: readonly string[]) => signal(ctx, user, ids, "seen"),
    markRead: (ids: readonly string[]) => signal(ctx, user, ids, "read"),
    resolve: (ids: readonly string[]) => signal(ctx, user, ids, "resolved"),
    /** Hide items from the inbox and stop their queued deliveries. */
    dismiss: (ids: readonly string[]) => signal(ctx, user, ids, "dismissed"),
    /** Show dismissed items again. Stopped deliveries stay stopped. */
    restore: (ids: readonly string[]) => signal(ctx, user, ids, "restored"),
  };
};
