import { Chat } from "chat";
import type { Adapter, ChatConfig, StateAdapter } from "chat";

import { createChatState } from "./chat-state.js";
import type {
  Audience,
  Feedback,
  NotificationEvent,
  Options,
} from "./contracts.js";
import { confirmOutcome, dispatchDue } from "./dispatch.js";
import type { Confirmation } from "./dispatch.js";
import { enqueue } from "./enqueue.js";
import { deliveries, feedback, recordFeedback } from "./history.js";
import type { DeliveryFilter } from "./history.js";
import { inbox, retire } from "./inbox.js";
import type { RetireOptions } from "./inbox.js";
import { configure } from "./runtime.js";
import type { Context } from "./runtime.js";
import { subscriptionApi } from "./subscriptions.js";
import { preferencesFor, setPreference } from "./type-preferences.js";
import type { TypePreference } from "./type-preferences.js";
import { key, lookup } from "./values.js";

export { defineNotification } from "./definitions.js";

export type {
  Audience,
  ChannelDefinition,
  Delivery,
  DeliveryGroup,
  DeliveryStatus,
  Digest,
  DigestDefinition,
  DigestEntry,
  DigestWindow,
  Feedback,
  InboxContent,
  InboxDefinition,
  InboxSignal,
  Json,
  NotificationDefinition,
  NotificationEvent,
  NotificationType,
  Observation,
  Options,
  Post,
  Receipt,
  Recipient,
  Route,
  Routes,
  ScheduledDigest,
  Template,
} from "./contracts.js";

export type { Database } from "./storage.js";

export type { Cursor, InboxItem, ListOptions, RetireOptions } from "./inbox.js";

export type { TypePreference } from "./type-preferences.js";

export type { Confirmation, DispatchReport } from "./dispatch.js";

export type {
  ChannelLabel,
  ChoiceRule,
  SubscriptionCatalog,
  SubscriptionDefinition,
  LocalizedText,
} from "./catalog.js";

export type {
  PreferenceMatrix,
  PreferenceChange,
  ChannelInfo,
  DigestChange,
  DigestSetting,
  SubscriptionRow,
} from "./matrix.js";

export type { Subscriber, SubscriberQuery } from "./subscriptions.js";

export type { DeliveryFilter } from "./history.js";

const scoped = (ctx: Context) => ({
  notify: (event: NotificationEvent) => enqueue(ctx, event),
  subscriptions: (scope = "default") => ({
    ...subscriptionApi(ctx, scope),
    notify: (event: NotificationEvent) => enqueue(ctx, event, scope),
  }),
  inbox: (userId: string) => inbox(ctx, userId),
  retire: (options: RetireOptions) => retire(ctx, options),
  getPreference: (userId: string, type: string) =>
    preferencesFor(ctx, userId, lookup(ctx.types, type, "notification type")),
  setPreference: (userId: string, preference: TypePreference) =>
    setPreference(ctx, userId, preference),
  dispatchDue: (limit?: number) => dispatchDue(ctx, limit),
  deliveries: (target: Audience, filter?: DeliveryFilter) =>
    deliveries(ctx, target, filter),
  confirmOutcome: (batchId: string, result: Confirmation) =>
    confirmOutcome(ctx, batchId, result),
  recordFeedback: (target: Audience, event: Feedback) =>
    recordFeedback(ctx, target, event),
  feedback: (target: Audience, deliveryId: string) =>
    feedback(ctx, target, deliveryId),
});

/** Borrow an initialized Chat instance without changing its state, handlers or lifetime. */
export const withNotifications = <A extends Record<string, Adapter>, S>(
  chat: Chat<A, S>,
  options: Options
) => {
  const runtime = configure(chat, options);

  const forTenant = (tenant: string) =>
    scoped({ ...runtime, tenant: key(tenant, "tenant") });

  return { chat, forTenant, ...forTenant("default") };
};

export type ChatOptions<A extends Record<string, Adapter>> = Omit<
  ChatConfig<A>,
  "state"
> & { state?: StateAdapter };

/** Own one new Chat instance. The caller still owns the database and scheduler. */
export const createNotifications = async <A extends Record<string, Adapter>>(
  options: Options & { chat: ChatOptions<A>; stateNamespace?: string }
) => {
  const chat = new Chat<A>({
    ...options.chat,
    state:
      options.chat.state ?? createChatState(options.db, options.stateNamespace),
  });

  const notifications = withNotifications(chat, options);
  await chat.initialize();

  return { ...notifications, close: () => chat.shutdown() };
};
