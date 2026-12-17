import type { Adapter, AdapterPostableMessage, PostableObject } from "chat";

import type { SubscriptionCatalog } from "./catalog.js";
import type { Database } from "./storage.js";

export type Post = AdapterPostableMessage | PostableObject;

export type Json =
  | string
  | number
  | boolean
  | null
  | Json[]
  | { [key: string]: Json };

export interface Route {
  /** Key of the adapter registered on the Chat instance. */
  adapter: string;
  /** An opaque routing identifier. Do not pass credentials or push endpoints. */
  threadId: string;
}

export type Routes = Readonly<Record<string, readonly Route[]>>;

export interface Recipient {
  id: string;
  locale?: string;
  routes?: Routes;
}

export interface Audience {
  kind: "user" | "shared";
  id: string;
}

export interface NotificationEvent {
  /** Unique within the tenant. Retrying the identical request returns the original receipt. */
  eventId: string;
  type: string;
  data: unknown;
  users?: readonly Recipient[];
  shared?: readonly Recipient[];
}

export interface InboxContent {
  title: string;
  body?: string;
  url?: string;
  actions?: { id: string; label: string; url?: string }[];
  data?: Json;
}

export interface Template<T> {
  tenant: string;
  eventId: string;
  type: string;
  target: Audience;
  locale: string;
  data: T;
}

export type MaybeAsync<T> = T | Promise<T>;

/** Inbox signals with their own methods. Applications can name further signals. */
export type InboxSignal =
  | "seen"
  | "read"
  | "resolved"
  | "dismissed"
  | "retired";

export interface ChannelDefinition<T> {
  enabledByDefault?: boolean;
  delayMs?: number;
  /** Set to false to keep this type on its normal delivery path even when a digest is active. */
  digest?: false;
  /**
   * Signals that stop a queued delivery of this channel: the built-in inbox signals and any
   * name the application sends with `inbox(user).signal(name, ids)`. Defaults to read,
   * resolved, dismissed and retired. Pass an empty list for notices that must always arrive.
   */
  stopOn?: readonly string[];
  /** @deprecated Use `stopOn`. `false` removes `read` from the default signals. */
  unlessRead?: boolean;
  group?: { id: string; key: (context: Template<T>) => string };
  /** Return null to veto this delivery. Called before an attempt, including retries. */
  render: (
    context: Template<T> & { deliveryId: string; channel: string; route: Route }
  ) => MaybeAsync<Post | null>;
}

export interface InboxDefinition<T> {
  required?: boolean;
  enabledByDefault?: boolean;
  groupBy?: (context: Template<T>) => string;
  render: (context: Template<T>) => InboxContent;
}

export interface NotificationDefinition<T> {
  id: string;
  /** Validate and return a JSON snapshot. The application owns authorization. */
  parse: (data: NotificationEvent["data"]) => T;
  inbox?: InboxDefinition<T>;
  channels?: Readonly<Record<string, ChannelDefinition<T>>>;
}

export interface DigestEntry {
  type: string;
  eventId: string;
  deliveryId: string;
  post: Post;
}

export interface Digest {
  tenant: string;
  target: Audience;
  locale: string;
  channel: string;
  route: Route;
  batchId: string;
  entries: readonly DigestEntry[];
}

export interface DigestWindow {
  intervalMinutes: number;
  /** UTC slot boundaries in epoch milliseconds. A new event at endsAt joins a later slot. */
  startsAt: number;
  endsAt: number;
}

export type ScheduledDigest = Digest & DigestWindow;

export interface DigestDefinition {
  channel: string;
  /** Whole minutes from UTC epoch boundaries. Zero uses the channel's usual delivery rules. */
  intervalMinutes: number;
  /** Allow personal overrides for this channel. Include the default and use 0 for normal delivery. */
  choices?: readonly number[];
  render: (digest: ScheduledDigest) => MaybeAsync<Post | null>;
}

export interface DeliveryGroup {
  id: string;
  channel: string;
  windowMs: number;
  minIntervalMs?: number;
  render: (digest: Digest) => MaybeAsync<Post | null>;
}

export interface Feedback {
  id: string;
  deliveryId: string;
  actorId: string;
  kind: string;
  details?: Json;
}

export interface Observation extends Feedback {
  tenant: string;
  target: Audience;
  observedAt: number;
}

export type DeliveryStatus =
  | "pending"
  | "sending"
  | "unknown"
  | "accepted"
  | "failed"
  | "cancelled";

export interface Delivery {
  id: string;
  eventId: string;
  itemId: string;
  channel: string;
  batchId: string;
  status: DeliveryStatus;
  cancelled: string | null;
  dueAt: number;
  /** The original scheduled slot, even if a retry changes dueAt. */
  digest?: DigestWindow;
  attempts: number;
  messageId: string | null;
  updatedAt: number;
}

export interface Receipt {
  eventId: string;
  duplicate: boolean;
  items: { id: string; target: Audience }[];
}

export interface ChatPort {
  getAdapter: (name: string) => Adapter | undefined;
}

export interface Options {
  db: Database;
  types: readonly NotificationType[];
  groups?: readonly DeliveryGroup[];
  digests?: readonly DigestDefinition[];
  /** Optional best-effort diagnostic, once per runtime, channel and push adapter registration. */
  onPushDigestWarning?: (message: string) => MaybeAsync<void>;
  catalog?: SubscriptionCatalog;
  defaultLocale?: string;
  now?: () => number;
  /** Only report "transient" if the service definitively rejected the request. */
  classifyError?: (
    // oxlint-disable-next-line anti-slop/no-unknown-parameters -- Adapters can throw arbitrary third-party errors. The host classifies them.
    error: unknown,
    route: Route
  ) => "transient" | "permanent" | "unknown";
  maxAttempts?: number;
  retryDelayMs?: number;
  sendingTimeoutMs?: number;
  onFeedback?: (event: Observation) => MaybeAsync<void>;
}

export type NotificationType = Omit<NotificationDefinition<string>, "parse"> & {
  snapshot: (data: NotificationEvent["data"]) => string;
};
