import type {
  Audience,
  NotificationEvent,
  NotificationType,
  Receipt,
  Recipient,
  Route,
  Template,
} from "./contracts.js";
import { channelOf } from "./definitions.js";
import { preferencesFor } from "./preferences.js";
import { change } from "./runtime.js";
import type { Changes, Context } from "./runtime.js";
import {
  digest,
  encode,
  indexById,
  integer,
  key,
  lookup,
  sql,
} from "./values.js";

interface Request {
  ctx: Context;
  type: NotificationType;
  snapshot: string;
  eventId: string;
  now: number;
}

interface Destination {
  recipient: Recipient;
  kind: Audience["kind"];
}

const normalize = (
  recipient: Recipient,
  kind: Audience["kind"],
  ctx: Context
) => {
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
    recipient: {
      id: key(recipient.id, "recipient"),
      locale: key(recipient.locale ?? ctx.defaultLocale, "locale"),
      routes,
    },
    kind,
  };
};

const destinations = (ctx: Context, event: NotificationEvent) => {
  const users = indexById(event.users ?? [], "user");
  const shared = indexById(event.shared ?? [], "shared target");

  return [
    ...[...users.values()].map((user) => normalize(user, "user", ctx)),
    ...[...shared.values()].map((target) => normalize(target, "shared", ctx)),
  ];
};

const getBatch = async (
  request: Request,
  template: Template<string>,
  channel: string,
  route: Route,
  statements: Changes
) => {
  const { ctx, type, now } = request;
  const { tenant } = ctx;
  const definition = channelOf(type, channel);
  const grouping = definition.group;
  const group = grouping && lookup(ctx.groups, grouping.id, "delivery group");
  const id = crypto.randomUUID();
  const earliest = integer(now + (definition.delayMs ?? 0), "delivery time");

  const series = grouping
    ? await digest([
        grouping.id,
        key(grouping.key(template), "group key"),
        template.target,
        template.locale,
        channel,
        route,
      ])
    : id;

  if (group) {
    const [existing] = await ctx.db.query<{ id: string }>(
      `SELECT id FROM nt_batches WHERE tenant = ? AND series = ? AND status = 'pending'
       AND attempts = 0 AND closes_at > ? ORDER BY closes_at LIMIT 1`,
      [tenant, series, now]
    );

    if (existing) {
      statements.push(
        sql(
          `UPDATE nt_batches SET due_at = CASE WHEN due_at < ? THEN ? ELSE due_at END, updated_at = ?
         WHERE tenant = ? AND id = ?`,
          earliest,
          earliest,
          now,
          tenant,
          existing.id
        )
      );

      return existing.id;
    }
  }

  const closesAt = integer(now + (group?.windowMs ?? 0), "window end");
  statements.push(
    sql(
      `INSERT INTO nt_batches (tenant, id, series, group_id, closes_at, due_at, interval_ms, status, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      tenant,
      id,
      series,
      group?.id ?? null,
      closesAt,
      Math.max(earliest, closesAt),
      group?.minIntervalMs ?? 0,
      now
    )
  );

  return id;
};

const selectRoutes = (
  type: NotificationType,
  recipient: Recipient,
  enabled: Set<string>
) => {
  const routes: { channel: string; route: Route }[] = [];
  const seen = new Set<string>();

  for (const [channel, values] of Object.entries(recipient.routes ?? {})) {
    if (
      !type.channels ||
      !Object.hasOwn(type.channels, channel) ||
      !enabled.has(channel)
    ) {
      continue;
    }

    for (const route of values) {
      const id = encode([channel, route.adapter, route.threadId]);

      if (!seen.has(id)) {
        routes.push({ channel, route });
        seen.add(id);
      }
    }
  }

  return routes;
};

const prepareItem = async (
  request: Request,
  { kind, recipient }: Destination
) => {
  const { type, ctx, eventId, now, snapshot } = request;
  const { tenant } = ctx;
  const target = { kind, id: recipient.id };
  const locale = recipient.locale ?? ctx.defaultLocale;

  const template = {
    tenant,
    eventId,
    type: type.id,
    target,
    locale,
    data: snapshot,
  };

  const prefs =
    kind === "user" ? await preferencesFor(ctx, recipient.id, type) : undefined;

  const inbox = prefs?.inbox?.enabled ? type.inbox : undefined;

  const enabled = prefs
    ? prefs.channels
        .filter((channel) => channel.enabled)
        .map((channel) => channel.id)
    : Object.keys(type.channels ?? {});

  const routes = selectRoutes(type, recipient, new Set(enabled));

  if (!inbox && !routes.length) {
    return null;
  }

  const id = crypto.randomUUID();
  const content = inbox?.render(template);

  if (content) {
    key(content.title, "inbox title");
  }

  const statements: Changes = [
    sql(
      `INSERT INTO nt_items (tenant, id, event_id, audience, owner_id, locale, content, group_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      tenant,
      id,
      eventId,
      kind,
      recipient.id,
      locale,
      content ? encode(content) : null,
      inbox?.groupBy ? key(inbox.groupBy(template), "inbox group") : null,
      now
    ),
  ];

  const deliveries = await Promise.all(
    routes.map(async ({ channel, route }) => {
      if (!ctx.chat.getAdapter(route.adapter)) {
        throw new Error(`Unknown Chat SDK adapter: ${route.adapter}`);
      }

      const batch = await getBatch(
        request,
        template,
        channel,
        route,
        statements
      );

      const unlessRead =
        kind === "user" && channelOf(type, channel).unlessRead !== false;

      return sql(
        `INSERT INTO nt_deliveries (tenant,id,item_id,batch_id,channel,thread_id,unless_read)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
        tenant,
        crypto.randomUUID(),
        id,
        batch,
        channel,
        encode(route),
        Number(unlessRead)
      );
    })
  );

  statements.push(...deliveries);

  return { item: { id, target }, statements };
};

const replay = async (ctx: Context, eventId: string) => {
  const items = await ctx.db.query<{
    id: string;
    audience: Audience["kind"];
    owner_id: string;
  }>(
    "SELECT id, audience, owner_id FROM nt_items WHERE tenant = ? AND event_id = ? ORDER BY id",
    [ctx.tenant, eventId]
  );

  return {
    eventId,
    duplicate: true,
    items: items.map((row) => ({
      id: row.id,
      target: { kind: row.audience, id: row.owner_id },
    })),
  };
};

export const enqueue = async (ctx: Context, event: NotificationEvent) => {
  const { tenant } = ctx;
  const eventId = key(event.eventId, "event ID");
  const type = lookup(ctx.types, event.type, "notification type");
  const snapshot = type.snapshot(event.data);
  const recipients = destinations(ctx, event);
  const fingerprint = await digest([type.id, snapshot, recipients]);

  return change<Receipt>(ctx, async (statements) => {
    const [existing] = await ctx.db.query<{ fingerprint: string }>(
      "SELECT fingerprint FROM nt_events WHERE tenant = ? AND event_id = ?",
      [tenant, eventId]
    );

    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        throw new Error("Event ID already used with a different notification");
      }

      return replay(ctx, eventId);
    }

    const now = ctx.now();
    const request = { ctx, eventId, type, snapshot, now };
    statements.push(
      sql(
        "INSERT INTO nt_events (tenant, event_id, type_id, fingerprint, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        tenant,
        eventId,
        type.id,
        fingerprint,
        snapshot,
        now
      )
    );

    const prepared = await Promise.all(
      recipients.map((destination) => prepareItem(request, destination))
    );

    const items: Receipt["items"] = [];

    for (const result of prepared) {
      if (result) {
        statements.push(...result.statements);
        items.push(result.item);
      }
    }

    return { eventId, duplicate: false, items };
  });
};
