import type {
  ChannelDefinition,
  DeliveryGroup,
  InboxDefinition,
  NotificationDefinition,
  NotificationType,
  Template,
} from "./contracts.js";
import { encode, indexById, integer, key, lookup } from "./values.js";

export const DEFAULT_STOP_SIGNALS = [
  "dismissed",
  "read",
  "resolved",
  "retired",
];

/** Lowercase letters, digits and hyphens: safe inside a portable LIKE pattern. */
const signalName = /^[a-z][a-z0-9-]{0,63}$/u;

export const validSignal = (name: string) => {
  if (!signalName.test(name)) {
    throw new TypeError(`Invalid signal name: ${name}`);
  }

  return name;
};

const stopSignals = ({
  stopOn,
  unlessRead,
}: Pick<ChannelDefinition<unknown>, "stopOn" | "unlessRead">) => {
  if (stopOn && unlessRead !== undefined) {
    throw new TypeError("Use either stopOn or unlessRead on a channel");
  }

  const names =
    stopOn ??
    DEFAULT_STOP_SIGNALS.filter(
      (name) => unlessRead !== false || name !== "read"
    );

  return [...new Set(names.map(validSignal))].toSorted();
};

const bindChannel = <T>(channel: ChannelDefinition<T>) => {
  const { group, render } = channel;

  return {
    enabledByDefault: channel.enabledByDefault,
    delayMs: channel.delayMs,
    digest: channel.digest,
    stopOn: stopSignals(channel),
    group: group && { id: group.id, key: (ctx) => group.key(decode(ctx)) },
    render: (ctx) => render({ ...ctx, ...decode<T>(ctx) }),
  } satisfies ChannelDefinition<string>;
};

const decode = <T>(context: Template<string>) => ({
  ...context,
  // SAFETY: data was serialized immediately after the app's parser recognized this type.
  data: JSON.parse(context.data) as T,
});

const bindInbox = <T>(inbox: InboxDefinition<T>) => {
  const { groupBy } = inbox;

  return {
    required: inbox.required,
    enabledByDefault: inbox.enabledByDefault,
    groupBy: groupBy && ((ctx) => groupBy(decode(ctx))),
    render: (ctx) => inbox.render(decode(ctx)),
  } satisfies InboxDefinition<string>;
};

/** Capture typed project templates while keeping heterogeneous declarations in one registry. */
export const defineNotification = <T>(definition: NotificationDefinition<T>) =>
  ({
    id: definition.id,
    snapshot: (data) => encode(definition.parse(data)),
    inbox: definition.inbox && bindInbox(definition.inbox),
    channels: Object.fromEntries(
      Object.entries(definition.channels ?? {}).map(([id, channel]) => [
        id,
        bindChannel(channel),
      ])
    ),
  }) satisfies NotificationType;

export const registry = (
  types: readonly NotificationType[],
  groups: readonly DeliveryGroup[]
) => {
  const byType = indexById(types, "notification type");
  const byGroup = indexById(groups, "delivery group");

  for (const group of groups) {
    integer(group.windowMs, "collection window", 1);
    integer(group.minIntervalMs ?? 0, "minimum interval");
    key(group.channel, "group channel");
  }

  for (const type of types) {
    const channels = Object.entries(type.channels ?? {});

    if (!type.inbox && !channels.length) {
      throw new TypeError(
        "A notification needs an inbox or an external channel"
      );
    }

    for (const [name, channel] of channels) {
      if (["inbox", "*"].includes(key(name, "channel"))) {
        throw new TypeError("Reserved channel name");
      }

      integer(channel.delayMs ?? 0, "delivery delay");

      if (
        channel.group &&
        lookup(byGroup, channel.group.id, "delivery group").channel !== name
      ) {
        throw new TypeError("The group belongs to another channel");
      }
    }
  }

  return { types: byType, groups: byGroup };
};

export const channelOf = (type: NotificationType, channel: string) => {
  if (!type.channels || !Object.hasOwn(type.channels, channel)) {
    throw new Error(`Unknown channel: ${channel}`);
  }

  const definition = type.channels[channel];

  if (!definition) {
    throw new Error("Missing channel definition");
  }

  return definition;
};
