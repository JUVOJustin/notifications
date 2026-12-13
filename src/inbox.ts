import type { InboxContent } from "./contracts.js";
import { cancelEmpty, change, stopQueued } from "./runtime.js";
import type { Context } from "./runtime.js";
import type { SqlValue } from "./storage.js";
import { integer, key, sql } from "./values.js";

export interface Cursor {
  createdAt: number;
  id: string;
}

export interface ListOptions {
  before?: Cursor;
  limit?: number;
  unreadOnly?: boolean;
  groupKey?: string;
}

export interface InboxItem extends Cursor {
  eventId: string;
  type: string;
  content: InboxContent;
  locale: string;
  groupKey: string | null;
  readAt: number | null;
  resolvedAt: number | null;
}

interface ItemRow {
  id: string;
  event_id: string;
  type_id: string;
  content: string;
  locale: string;
  group_key: string | null;
  created_at: number;
  read_at: number | null;
  resolved_at: number | null;
}

const mapItem = (row: ItemRow) =>
  ({
    id: row.id,
    eventId: row.event_id,
    type: row.type_id,
    locale: row.locale,
    groupKey: row.group_key,
    createdAt: Number(row.created_at),
    readAt: row.read_at === null ? null : Number(row.read_at),
    resolvedAt: row.resolved_at === null ? null : Number(row.resolved_at),
    // SAFETY: only the typed inbox renderer writes content.
    content: JSON.parse(row.content) as InboxContent,
  }) satisfies InboxItem;

const visible =
  "i.tenant = ? AND i.audience = 'user' AND i.owner_id = ? AND i.content IS NOT NULL";

const list = async (
  { db, tenant }: Context,
  user: string,
  { before, limit = 30, unreadOnly, groupKey }: ListOptions = {}
) => {
  const params: SqlValue[] = [tenant, user];
  const clauses = [visible];

  if (unreadOnly) {
    clauses.push("i.read_at IS NULL");
  }

  if (groupKey !== undefined) {
    clauses.push("i.group_key = ?");
    params.push(key(groupKey, "group"));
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

const signal = (
  ctx: Context,
  user: string,
  ids: readonly string[],
  kind: "read" | "resolved"
) => {
  const { tenant } = ctx;
  const distinct = [...new Set(ids.map((id) => key(id)))];

  return change(ctx, (statements) => {
    const now = ctx.now();
    const column = kind === "read" ? "read_at" : "resolved_at";
    const condition = kind === "read" ? " AND unless_read = 1" : "";

    for (let offset = 0; offset < distinct.length; offset += 80) {
      const chunk = distinct.slice(offset, offset + 80);
      const where = `tenant = ? AND audience = 'user' AND owner_id = ? AND id IN (${chunk.map(() => "?").join(",")})`;
      statements.push(
        sql(
          `UPDATE nt_items SET ${column} = ? WHERE ${where} AND ${column} IS NULL`,
          now,
          tenant,
          user,
          ...chunk
        ),
        stopQueued(
          ctx,
          kind,
          `item_id IN (SELECT id FROM nt_items WHERE ${where})${condition}`,
          tenant,
          user,
          ...chunk
        )
      );
    }

    if (distinct.length) {
      statements.push(cancelEmpty(ctx));
    }

    return Promise.resolve();
  });
};

export const inbox = (ctx: Context, user: string) => {
  key(user, "user");

  return {
    list: (options?: ListOptions) => list(ctx, user, options),
    groups: (limit = 30) => groups(ctx, user, limit),
    unreadCount: async () => {
      const [row] = await ctx.db.query<{ total: number }>(
        `SELECT COUNT(*) AS total FROM nt_items i WHERE ${visible} AND i.read_at IS NULL`,
        [ctx.tenant, user]
      );

      return Number(row?.total ?? 0);
    },
    markRead: (ids: readonly string[]) => signal(ctx, user, ids, "read"),
    resolve: (ids: readonly string[]) => signal(ctx, user, ids, "resolved"),
  };
};
