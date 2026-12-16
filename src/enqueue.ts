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
import { digestEnd, digestSelections } from "./digests.js";
import { normalizeUsers } from "./members.js";
import { change } from "./runtime.js";
import type { Changes, Context } from "./runtime.js";
import { subscribers } from "./subscriptions.js";
import { preferencesFor } from "./type-preferences.js";
import { digest, encode, integer, key, lookup, sql } from "./values.js";

interface Request {
  ctx: Context;
  type: NotificationType;
  snapshot: string;
  scope: string;
  subscription?: string;
  selections: ReadonlyMap<string, ReadonlyMap<string, number>>;
  eventId: string;
  now: number;
}

interface Destination {
  recipient: Recipient;
  kind: Audience["kind"];
  enabled?: string[];
}

const batchPlan = async (
  request: Request,
  template: Template<string>,
  channel: string,
  route: Route
) => {
  const { ctx, type, now } = request;
  const definition = channelOf(type, channel);

  const personal =
    template.target.kind === "user"
      ? request.selections.get(template.target.id)
      : undefined;

  const minutes =
    definition.digest === false
      ? 0
      : (personal?.get(channel) ??
        ctx.digests.get(channel)?.intervalMinutes ??
        0);

  const grouping = minutes ? undefined : definition.group;
  const group = grouping && lookup(ctx.groups, grouping.id, "delivery group");
  const earliest = integer(now + (definition.delayMs ?? 0), "delivery time");

  const closesAt = minutes
    ? digestEnd(now, earliest, minutes)
    : integer(now + (group?.windowMs ?? 0), "window end");

  let series: string | undefined;

  if (minutes) {
    // A scheduled series spans all topics within this exact audience, route and context.
    series = await digest({
      scope: request.scope,
      target: template.target,
      locale: template.locale,
      channel,
      route,
      minutes,
    });
  } else if (grouping) {
    series = await digest([
      grouping.id,
      ...(request.scope === "default" ? [] : [request.scope]),
      key(grouping.key(template), "group key"),
      template.target,
      template.locale,
      channel,
      route,
    ]);
  }

  return { group, series, minutes, closesAt, earliest };
};

const getBatch = async (
  request: Request,
  template: Template<string>,
  channel: string,
  route: Route,
  statements: Changes
) => {
  const { ctx, now } = request;
  const { tenant } = ctx;

  const { group, series, minutes, closesAt, earliest } = await batchPlan(
    request,
    template,
    channel,
    route
  );

  if (series) {
    // A delay can put a later event in an earlier slot than its predecessor.
    const window = minutes ? "closes_at = ?" : "closes_at > ?";

    const [existing] = await ctx.db.query<{ id: string }>(
      `SELECT id FROM nt_batches WHERE tenant = ? AND series = ? AND status = 'pending'
       AND attempts = 0 AND ${window} ORDER BY closes_at LIMIT 1`,
      [tenant, series, minutes ? closesAt : now]
    );

    if (existing && minutes) {
      return existing.id;
    }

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

  const id = crypto.randomUUID();
  statements.push(
    sql(
      `INSERT INTO nt_batches (tenant, id, series, group_id, closes_at, due_at, interval_ms, digest_minutes, status, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      tenant,
      id,
      series ?? id,
      group?.id ?? null,
      closesAt,
      Math.max(earliest, closesAt),
      group?.minIntervalMs ?? 0,
      minutes || null,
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
  { kind, recipient, enabled: selection }: Destination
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
    kind === "user" && !selection
      ? await preferencesFor(ctx, recipient.id, type)
      : undefined;

  const showInbox = selection
    ? selection.includes("inbox")
    : prefs?.inbox?.enabled;

  const inbox = showInbox ? type.inbox : undefined;

  const enabled =
    selection ??
    (prefs
      ? prefs.channels
          .filter((channel) => channel.enabled)
          .map((channel) => channel.id)
      : Object.keys(type.channels ?? {}));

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

  if (kind === "user" && request.subscription) {
    statements.push(
      sql(
        "INSERT INTO nt_item_subscriptions (tenant,item_id,context_id,subscription_id) VALUES (?,?,?,?)",
        tenant,
        id,
        request.scope,
        request.subscription
      )
    );
  }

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

      const stopOn = channelOf(type, channel).stopOn ?? [];
      // `unless_read` stays filled for hosts that read the 0.4 column.
      const unlessRead = kind === "user" && stopOn.includes("read");

      return sql(
        `INSERT INTO nt_deliveries (tenant,id,item_id,batch_id,channel,thread_id,unless_read,stop_on)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        tenant,
        crypto.randomUUID(),
        id,
        batch,
        channel,
        encode(route),
        Number(unlessRead),
        `,${stopOn.join(",")},`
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

export const enqueue = async (
  ctx: Context,
  event: NotificationEvent,
  via?: string
) => {
  const { tenant } = ctx;
  const eventId = key(event.eventId, "event ID");
  const type = lookup(ctx.types, event.type, "notification type");
  const snapshot = type.snapshot(event.data);
  const topic = ctx.catalog.byType.get(type.id);

  if (via !== undefined && !topic) {
    throw new TypeError("Register a subscription for this notification type");
  }

  if (
    via !== undefined &&
    Object.hasOwn(event, "users") &&
    !Array.isArray(event.users)
  ) {
    throw new TypeError(
      "Pass an explicit users array or omit it to use stored membership"
    );
  }

  const scope = via ?? "default";
  const directory = via !== undefined && event.users === undefined;

  const direct: Destination[] = normalizeUsers(ctx, event.users ?? []).map(
    (recipient) => ({ recipient, kind: "user" })
  );

  const shared: Destination[] = normalizeUsers(ctx, event.shared ?? []).map(
    (recipient) => ({ recipient, kind: "shared" })
  );

  const identity: unknown[] = [type.id, snapshot, [...direct, ...shared]];

  if (directory || scope !== "default") {
    identity.push(scope, directory);
  }

  const fingerprint = await digest(identity);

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

    let people = direct;

    if (topic) {
      const candidates = directory
        ? { type: type.id }
        : { type: type.id, users: direct.map((entry) => entry.recipient) };

      const selected = await subscribers(ctx, scope, candidates);

      people = selected.map((recipient) => ({
        recipient,
        kind: "user",
        enabled: recipient.channels,
      }));
    }

    const recipients = [...people, ...shared];

    const request = {
      ctx,
      eventId,
      type,
      snapshot,
      now,
      scope,
      subscription: topic?.id,
      selections: await digestSelections(
        ctx,
        scope,
        people.map(({ recipient }) => recipient.id)
      ),
    };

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
