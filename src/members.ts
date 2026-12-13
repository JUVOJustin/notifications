import type { Recipient, Routes } from "./contracts.js";
import { cancelEmpty, change, stopQueued } from "./runtime.js";
import type { Context } from "./runtime.js";
import { encode, indexById, key, lookup, sql } from "./values.js";

export const normalizeRecipient = (recipient: Recipient, ctx: Context) => {
  const routes = Object.fromEntries(
    Object.entries(recipient.routes ?? {})
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([channel, values]) => [
        key(channel, "channel"),
        values.map(({ adapter, threadId }) => ({
          adapter: key(adapter, "adapter"),
          threadId: key(threadId, "thread ID"),
        })),
      ])
  );

  return {
    id: key(recipient.id, "recipient"),
    locale: key(recipient.locale ?? ctx.defaultLocale, "locale"),
    routes,
  };
};

export const normalizeUsers = (ctx: Context, users: readonly Recipient[]) => {
  const indexed = indexById(users, "recipient");

  return [...indexed.values()].map((user) => normalizeRecipient(user, ctx));
};

export const upsertMembers = async (
  ctx: Context,
  scope: string,
  subscription: string,
  users: readonly Recipient[]
) => {
  lookup(ctx.catalog.topics, subscription, "subscription");
  const members = normalizeUsers(ctx, users);
  await change(ctx, (statements) => {
    for (const member of members) {
      statements.push(
        sql(
          `INSERT INTO nt_members (tenant,context_id,subscription_id,owner_id,locale,routes)
        VALUES (?,?,?,?,?,?) ON CONFLICT (tenant,context_id,subscription_id,owner_id)
        DO UPDATE SET locale = excluded.locale, routes = excluded.routes`,
          ctx.tenant,
          scope,
          subscription,
          member.id,
          member.locale,
          encode(member.routes)
        )
      );
    }

    return Promise.resolve();
  });
};

export const cancelFor = (
  ctx: Context,
  scope: string,
  subscription: string,
  user: string,
  channel: string,
  reason: string
) => {
  const personal = stopQueued(
    ctx,
    reason,
    `(channel = ? OR ? = '*') AND item_id IN (
     SELECT i.id FROM nt_items i JOIN nt_item_subscriptions s ON s.tenant = i.tenant AND s.item_id = i.id
     WHERE i.tenant = ? AND i.audience = 'user' AND i.owner_id = ? AND s.context_id = ? AND s.subscription_id = ?
   )`,
    channel,
    channel,
    ctx.tenant,
    user,
    scope,
    subscription
  );

  const statements = [personal];

  // Jobs created before the subscription migration belong to the default context.
  if (scope === "default") {
    const { types } = lookup(
      ctx.catalog.topics,
      subscription,
      "subscription"
    ).definition;

    for (let start = 0; start < types.length; start += 80) {
      const ids = types.slice(start, start + 80);
      statements.push(
        stopQueued(
          ctx,
          reason,
          `(channel = ? OR ? = '*') AND item_id IN (
          SELECT i.id FROM nt_items i JOIN nt_events e ON i.tenant=e.tenant AND i.event_id=e.event_id
          LEFT JOIN nt_item_subscriptions s ON s.tenant=i.tenant AND s.item_id=i.id
          WHERE i.tenant = ? AND i.audience = 'user' AND i.owner_id = ? AND s.item_id IS NULL
          AND e.type_id IN (${ids.map(() => "?").join(",")})
        )`,
          channel,
          channel,
          ctx.tenant,
          user,
          ...ids
        )
      );
    }
  }

  return statements;
};

export const removeMembers = async (
  ctx: Context,
  scope: string,
  subscription: string,
  ids: readonly string[]
) => {
  lookup(ctx.catalog.topics, subscription, "subscription");
  const distinct = new Set(ids.map((id) => key(id, "member")));
  await change(ctx, (statements) => {
    for (const id of distinct) {
      statements.push(
        sql(
          "DELETE FROM nt_members WHERE tenant = ? AND context_id = ? AND subscription_id = ? AND owner_id = ?",
          ctx.tenant,
          scope,
          subscription,
          id
        ),
        ...cancelFor(ctx, scope, subscription, id, "*", "membership-removed")
      );
    }

    if (distinct.size) {
      statements.push(cancelEmpty(ctx));
    }

    return Promise.resolve();
  });
};

export const members = async (
  ctx: Context,
  scope: string,
  subscription: string
) => {
  const rows = await ctx.db.query<{
    owner_id: string;
    locale: string;
    routes: string;
  }>(
    "SELECT owner_id,locale,routes FROM nt_members WHERE tenant = ? AND context_id = ? AND subscription_id = ? ORDER BY owner_id",
    [ctx.tenant, scope, subscription]
  );

  return rows.map((row) => ({
    id: row.owner_id,
    locale: row.locale,
    // SAFETY: upsertMembers stores normalized JSON with opaque Chat SDK routes only.
    routes: JSON.parse(row.routes) as Routes,
  }));
};
