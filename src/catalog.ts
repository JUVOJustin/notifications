import type { NotificationType } from "./contracts.js";
import type { SubscriptionRow } from "./matrix.js";
import { indexById, key, lookup } from "./values.js";

export type LocalizedText = string | ((locale: string) => string);

export interface ChannelLabel {
  id: string;
  label: LocalizedText;
  description?: LocalizedText;
}

export interface ChoiceRule {
  required?: boolean;
  enabledByDefault?: boolean;
}

export interface SubscriptionDefinition extends ChannelLabel, ChoiceRule {
  types: readonly string[];
  group?: LocalizedText;
  /** Override defaults for any channel provided by at least one of the selected types. */
  channels?: Readonly<Record<string, ChoiceRule>>;
}

export interface SubscriptionCatalog {
  channels: readonly ChannelLabel[];
  subscriptions: readonly SubscriptionDefinition[];
}

interface Flag {
  required: boolean;
  enabledByDefault: boolean;
}

export interface Topic extends Flag {
  id: string;
  definition: SubscriptionDefinition;
  channels: Map<string, Flag>;
}

const flag = (required: boolean, enabled: boolean) =>
  ({ required, enabledByDefault: required || enabled }) satisfies Flag;

export const typeChannels = (type: NotificationType) => {
  const channels = new Map<string, Flag>();

  if (type.inbox) {
    channels.set(
      "inbox",
      flag(Boolean(type.inbox.required), type.inbox.enabledByDefault ?? true)
    );
  }

  for (const [id, channel] of Object.entries(type.channels ?? {})) {
    channels.set(id, flag(false, channel.enabledByDefault ?? true));
  }

  return channels;
};

const compile = (
  definition: SubscriptionDefinition,
  types: ReadonlyMap<string, NotificationType>,
  labels: Map<string, ChannelLabel>
) => {
  const channels = new Map<string, Flag>();

  if (!definition.types.length) {
    throw new TypeError(
      "Each subscription must cover at least one notification type"
    );
  }

  for (const id of definition.types) {
    for (const [name, rule] of typeChannels(
      lookup(types, id, "notification type")
    )) {
      lookup(labels, name, "channel label");
      const prior = channels.get(name);
      channels.set(
        name,
        flag(
          rule.required || Boolean(prior?.required),
          rule.enabledByDefault && prior?.enabledByDefault !== false
        )
      );
    }
  }

  for (const [name, rule] of Object.entries(definition.channels ?? {})) {
    const base = lookup(channels, name, "subscription channel");
    channels.set(
      name,
      flag(
        base.required || Boolean(rule.required),
        rule.enabledByDefault ?? base.enabledByDefault
      )
    );
  }

  const required =
    Boolean(definition.required) ||
    [...channels.values()].some((channel) => channel.required);

  return {
    id: definition.id,
    definition,
    channels,
    ...flag(required, definition.enabledByDefault ?? true),
  } satisfies Topic;
};

export const compileCatalog = (
  types: ReadonlyMap<string, NotificationType>,
  catalog?: SubscriptionCatalog
) => {
  const labels = indexById(catalog?.channels ?? [], "channel label");
  const byType = new Map<string, Topic>();
  const topics = new Map<string, Topic>();
  const declarations = indexById(catalog?.subscriptions ?? [], "subscription");

  for (const [id, definition] of declarations) {
    const topic = compile(definition, types, labels);
    topics.set(id, topic);

    for (const type of definition.types) {
      if (byType.has(type)) {
        throw new TypeError(
          `A type belongs to exactly one subscription: ${type}`
        );
      }

      byType.set(type, topic);
    }
  }

  return { labels, byType, topics };
};

export const translate = (text: LocalizedText, locale: string) =>
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- Labels are either project translation functions or already localized strings.
  key(typeof text === "function" ? text(locale) : text, "label");

export interface StoredChoice {
  owner_id: string;
  source: "type" | "subscription";
  subject: string;
  channel: string;
  enabled: number;
}

const allowed = (
  rule: Flag,
  choices: StoredChoice[],
  channel: string,
  muted = false
) => {
  if (rule.required) {
    return true;
  }

  const matching = choices.filter((choice) => choice.channel === channel);
  const own = matching.find((choice) => choice.source === "subscription");

  if (own) {
    return Boolean(own.enabled);
  }

  if (muted) {
    return false;
  }

  // Old per-type opt-outs take precedence over defaults when several types share a new row.
  return matching.length
    ? matching.every((choice) => Boolean(choice.enabled))
    : rule.enabledByDefault;
};

export const decide = (topic: Topic, all: StoredChoice[]) => {
  const choices = all.filter((row) =>
    row.source === "subscription"
      ? row.subject === topic.id
      : topic.definition.types.includes(row.subject)
  );

  const muted =
    topic.required &&
    choices.some((choice) => choice.channel === "*" && !choice.enabled);

  return {
    enabled: allowed(topic, choices, "*"),
    required: topic.required,
    channels: [...topic.channels].map(([id, rule]) => ({
      id,
      enabled: allowed(rule, choices, id, muted),
      required: rule.required,
    })),
  };
};

export const describeTopic = (
  topic: Topic,
  choices: StoredChoice[],
  locale: string
) => {
  const { label, description, group } = topic.definition;

  const row: SubscriptionRow = {
    id: topic.id,
    label: translate(label, locale),
    ...decide(topic, choices),
  };

  if (description) {
    row.description = translate(description, locale);
  }

  if (group) {
    row.group = translate(group, locale);
  }

  return row;
};
