import type { NotificationType } from "./contracts.js";
import { channelOf } from "./definitions.js";
import { cancelEmpty, change, stopQueued } from "./runtime.js";
import type { Context } from "./runtime.js";
import { mappedPreference, saveChoices } from "./subscriptions.js";
import { key, lookup, sql } from "./values.js";

export interface TypePreference {
  type: string;
  /** Omit to switch the whole type on or off. */
  channel?: string;
  enabled: boolean;
}

interface StoredPreference {
  channel: string;
  enabled: number;
}

export const preferencesFor = async (
  ctx: Context,
  user: string,
  type: NotificationType
) => {
  const topic = ctx.catalog.byType.get(type.id);

  if (topic) {
    return mappedPreference(ctx, user, type, topic);
  }

  const rows = await ctx.db.query<StoredPreference>(
    "SELECT channel, enabled FROM nt_preferences WHERE tenant = ? AND owner_id = ? AND type_id = ?",
    [ctx.tenant, key(user, "user"), type.id]
  );

  const values = new Map(
    rows.map((row) => [row.channel, Boolean(row.enabled)])
  );

  const enabled = values.get("*") ?? true;
  const { inbox } = type;

  return {
    type: type.id,
    enabled,
    inbox: inbox && {
      enabled: Boolean(
        inbox.required ||
        (enabled && (values.get("inbox") ?? inbox.enabledByDefault ?? true))
      ),
      required: inbox.required ?? false,
    },
    channels: Object.entries(type.channels ?? {}).map(([id, channel]) => ({
      id,
      enabled: enabled && (values.get(id) ?? channel.enabledByDefault ?? true),
    })),
  };
};

export const setPreference = async (
  ctx: Context,
  user: string,
  input: TypePreference
) => {
  const { tenant } = ctx;
  const type = lookup(ctx.types, input.type, "notification type");
  const channel = input.channel ?? "*";
  key(user, "user");

  if (channel === "inbox") {
    if (!type.inbox || (type.inbox.required && !input.enabled)) {
      throw new Error("Cannot change this inbox setting");
    }
  } else if (input.channel !== undefined) {
    channelOf(type, channel);
  }

  if (input.enabled !== true && input.enabled !== false) {
    throw new TypeError("Expected a boolean preference");
  }

  const topic = ctx.catalog.byType.get(type.id);

  if (topic) {
    await saveChoices(ctx, "default", user, [
      {
        subscription: topic.id,
        channel: input.channel,
        enabled: input.enabled,
      },
    ]);

    return;
  }

  await change(ctx, (statements) => {
    statements.push(
      sql(
        `INSERT INTO nt_preferences (tenant, owner_id, type_id, channel, enabled) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (tenant, owner_id, type_id, channel) DO UPDATE SET enabled = excluded.enabled`,
        tenant,
        user,
        type.id,
        channel,
        Number(input.enabled)
      )
    );

    if (!input.enabled && channel !== "inbox") {
      statements.push(
        stopQueued(
          ctx,
          "opted-out",
          `(channel = ? OR ? = '*')
           AND item_id IN (SELECT i.id FROM nt_items i JOIN nt_events e ON i.tenant = e.tenant AND i.event_id = e.event_id
             WHERE i.tenant = ? AND i.audience = 'user' AND i.owner_id = ? AND e.type_id = ?)`,
          channel,
          channel,
          tenant,
          user,
          type.id
        ),
        cancelEmpty(ctx)
      );
    }

    return Promise.resolve();
  });
};
