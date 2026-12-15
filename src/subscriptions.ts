import { decide, describeTopic, translate, typeChannels } from "./catalog.js";
import type { StoredChoice, Topic } from "./catalog.js";
import type { NotificationType, Recipient, Routes } from "./contracts.js";
import { digestChoice, digestSelections } from "./digests.js";
import type {
  ChannelInfo,
  DigestChange,
  PreferenceChange,
  PreferenceMatrix,
} from "./matrix.js";
import {
  cancelFor,
  members,
  normalizeUsers,
  removeMembers,
  upsertMembers,
} from "./members.js";
import { cancelEmpty, change } from "./runtime.js";
import type { Context } from "./runtime.js";
import { key, lookup, sql } from "./values.js";

export interface Subscriber extends Recipient {
  locale: string;
  routes: Routes;
  channels: string[];
}

export type SubscriberQuery = (
  | { type: string; subscription?: never }
  | { subscription: string; type?: never }
) & { users?: readonly Recipient[]; channel?: string };

const choicesFor = async (
  ctx: Context,
  scope: string,
  users: readonly string[]
) => {
  const result = new Map<string, StoredChoice[]>();

  // Two IN lists plus scope parameters stay below the D1 bind limit.
  for (let start = 0; start < users.length; start += 45) {
    const ids = users.slice(start, start + 45);
    const fields = ids.map(() => "?").join(",");

    // oxlint-disable-next-line no-await-in-loop -- Bound database concurrency even for large authorized lists.
    const rows = await ctx.db.query<StoredChoice>(
      `SELECT owner_id, 'subscription' AS source, subscription_id AS subject, channel, enabled
        FROM nt_choices WHERE tenant = ? AND context_id = ? AND owner_id IN (${fields})
      UNION ALL SELECT owner_id, 'type' AS source, type_id AS subject, channel, enabled
        FROM nt_preferences WHERE tenant = ? AND owner_id IN (${fields})`,
      [ctx.tenant, scope, ...ids, ctx.tenant, ...ids]
    );

    for (const row of rows) {
      const existing = result.get(row.owner_id);

      if (existing) {
        existing.push(row);
      } else {
        result.set(row.owner_id, [row]);
      }
    }
  }

  return result;
};

const matrix = async (
  ctx: Context,
  scope: string,
  user: string,
  language = ctx.defaultLocale
) => {
  const locale = key(language, "locale");
  const choices = await choicesFor(ctx, scope, [key(user, "user")]);
  const rows = choices.get(user) ?? [];
  const { labels, topics } = ctx.catalog;
  const selections = await digestSelections(ctx, scope, [user]);
  const personal = selections.get(user);

  return {
    channels: [...labels.values()].map(({ id, label, description }) => {
      const channel: ChannelInfo = { id, label: translate(label, locale) };
      const policy = ctx.digests.get(id);

      if (policy?.choices) {
        channel.digest = {
          intervalMinutes: personal?.get(id) ?? policy.intervalMinutes,
          choices: [...policy.choices],
        };
      }

      if (description) {
        channel.description = translate(description, locale);
      }

      return channel;
    }),
    subscriptions: [...topics.values()].map((topic) =>
      describeTopic(topic, rows, locale)
    ),
  } satisfies PreferenceMatrix;
};

const validateChange = (ctx: Context, input: PreferenceChange) => {
  const topic = lookup(ctx.catalog.topics, input.subscription, "subscription");

  const channel =
    input.channel === undefined ? "*" : key(input.channel, "channel");

  const rule =
    input.channel === undefined
      ? topic
      : lookup(topic.channels, channel, "subscription channel");

  if (input.enabled !== true && input.enabled !== false) {
    throw new TypeError("Expected a boolean preference");
  }

  if (rule.required && !input.enabled) {
    throw new Error("Cannot disable a required setting");
  }

  return { subscription: topic.id, channel, enabled: input.enabled };
};

type ProfileChange = PreferenceChange | DigestChange;

export const saveChoices = async (
  ctx: Context,
  scope: string,
  user: string,
  changes: readonly ProfileChange[]
) => {
  key(user, "user");

  const edits = changes.map((input) =>
    "intervalMinutes" in input
      ? digestChoice(ctx, scope, user, input)
      : validateChange(ctx, input)
  );

  await change(ctx, (statements) => {
    let cancelled = false;

    for (const edit of edits) {
      if ("sql" in edit) {
        statements.push(edit);
        continue;
      }

      const { subscription, channel, enabled } = edit;
      statements.push(
        sql(
          `INSERT INTO nt_choices (tenant,context_id,owner_id,subscription_id,channel,enabled) VALUES (?,?,?,?,?,?)
        ON CONFLICT (tenant,context_id,owner_id,subscription_id,channel) DO UPDATE SET enabled = excluded.enabled`,
          ctx.tenant,
          scope,
          user,
          subscription,
          channel,
          Number(enabled)
        )
      );

      if (!enabled && channel !== "inbox") {
        statements.push(
          ...cancelFor(ctx, scope, subscription, user, channel, "opted-out")
        );
        cancelled = true;
      }
    }

    if (cancelled) {
      statements.push(cancelEmpty(ctx));
    }

    return Promise.resolve();
  });
};

export const mappedPreference = async (
  ctx: Context,
  user: string,
  type: NotificationType,
  topic: Topic
) => {
  const choices = await choicesFor(ctx, "default", [key(user, "user")]);
  const settings = decide(topic, choices.get(user) ?? []);
  const supported = typeChannels(type);
  const inbox = settings.channels.find((channel) => channel.id === "inbox");

  return {
    type: type.id,
    enabled: settings.enabled,
    inbox: type.inbox &&
      inbox && {
        enabled: settings.enabled && inbox.enabled,
        required: inbox.required,
      },
    channels: settings.channels
      .filter((channel) => channel.id !== "inbox" && supported.has(channel.id))
      .map((channel) => ({
        id: channel.id,
        enabled: settings.enabled && channel.enabled,
      })),
  };
};

const select = (ctx: Context, query: SubscriberQuery) => {
  if (query.subscription !== undefined && query.type === undefined) {
    const topic = lookup(
      ctx.catalog.topics,
      query.subscription,
      "subscription"
    );

    return { topic, channels: topic.channels };
  }

  if (query.type === undefined || query.subscription !== undefined) {
    throw new TypeError("Select exactly one subscription or notification type");
  }

  const topic = lookup(
    ctx.catalog.byType,
    query.type,
    "subscribed notification type"
  );

  return {
    topic,
    channels: typeChannels(lookup(ctx.types, query.type, "notification type")),
  };
};

export const subscribers = async (
  ctx: Context,
  scope: string,
  query: SubscriberQuery
) => {
  const { topic, channels } = select(ctx, query);

  if (Object.hasOwn(query, "users") && !Array.isArray(query.users)) {
    throw new TypeError(
      "Pass an explicit users array or omit it to use stored membership"
    );
  }

  if (query.channel !== undefined) {
    lookup(channels, query.channel, "subscription channel");
  }

  const candidates =
    query.users === undefined
      ? await members(ctx, scope, topic.id)
      : normalizeUsers(ctx, query.users);

  const choices = await choicesFor(
    ctx,
    scope,
    candidates.map((recipient) => recipient.id)
  );

  const recipients: Subscriber[] = [];

  for (const user of candidates) {
    const settings = decide(topic, choices.get(user.id) ?? []);

    if (!settings.enabled) {
      continue;
    }

    const enabled = settings.channels
      .filter(
        (channel) =>
          channel.enabled &&
          channels.has(channel.id) &&
          (query.channel === undefined || channel.id === query.channel)
      )
      .map((channel) => channel.id);

    if (enabled.length) {
      const routes = Object.fromEntries(
        Object.entries(user.routes).filter(([id]) => enabled.includes(id))
      );

      recipients.push({
        id: user.id,
        locale: user.locale,
        routes,
        channels: enabled,
      });
    }
  }

  return recipients;
};

export const subscriptionApi = (ctx: Context, scope: string) => {
  key(scope, "subscription context");

  return {
    matrix: (user: string, locale?: string) => matrix(ctx, scope, user, locale),
    update: async (
      user: string,
      patch: ProfileChange | ProfileChange[],
      locale?: string
    ) => {
      await saveChoices(
        ctx,
        scope,
        user,
        Array.isArray(patch) ? patch : [patch]
      );

      return matrix(ctx, scope, user, locale);
    },
    upsertMembers: (subscription: string, users: readonly Recipient[]) =>
      upsertMembers(ctx, scope, subscription, users),
    removeMembers: (subscription: string, ids: readonly string[]) =>
      removeMembers(ctx, scope, subscription, ids),
    subscribers: (query: SubscriberQuery) => subscribers(ctx, scope, query),
  };
};
