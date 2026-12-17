# Delivery rules

## Targets and channels

Register each type with `defineNotification`. Its synchronous `parse` validates an input and returns a plain JSON snapshot. The application owns localization, text interpolation and authorization. A type can have an inbox, external channels, or both. Channel keys are logical names such as `mail`, `browser` and `team`. Use an array of routes per channel for multiple devices. The `adapter` key selects a registered Chat SDK adapter. The application resolves any required recipient or platform IDs.

Supply `users` and `shared` independently. A shared recipient has its own ID, language, routes and grouping keys. The template receives `target.kind`, so it can render safe shared content. An application must explicitly authorize the content it sends to a group. A user's preferences and read signals affect only that user.

```ts
await garden.notify({
  eventId: "sprout-2",
  type: "sprout",
  data: "Mint",
  users: [
    {
      id: "fern",
      locale: "de",
      routes: {
        browser: [{ adapter: "webpush", threadId: "webpush:device_7" }],
      },
    },
  ],
  shared: [
    {
      id: "greenhouse",
      locale: "en",
      routes: {
        team: [{ adapter: "record", threadId: "record:greenhouse" }],
      },
    },
  ],
});
```

Replaying the identical request with the same event ID returns `duplicate: true` and the original item IDs. Reusing an ID with a different payload or recipient selection fails. Keep IDs, snapshots, array order and routing stable across transport retries.

## Grouping and personal choices

Use [scheduled summaries](digests.md) to collect every eligible message on an email or chat channel at regular clock times; keep browser push immediate and replace cards with a collapse key instead. Use a delivery group for a window that starts with activity on a particular entity. When a scheduled summary is active, it replaces the group for that channel. Set `digest: false` on a type's channel to keep its original behavior.

```ts
const updates = {
  id: "garden",
  channel: "mail",
  windowMs: 300_000,
  minIntervalMs: 60_000,
  render: ({ entries }) => entries.map(({ post }) => post).join("\n"),
};

const harvest = defineNotification({
  id: "harvest",
  parse: parseHarvest,
  inbox: {
    groupBy: ({ data }) => data.bed,
    render: ({ data }) => ({ title: data.plant }),
  },
  channels: {
    mail: {
      delayMs: 300_000,
      group: { id: "garden", key: ({ data }) => data.bed },
      render: ({ data }) => data.plant,
    },
  },
});
```

Register `groups: [updates]` and reference it from any types sharing the channel. The example uses text-only entries. A group renderer can also combine cards or native postable objects. The window starts with its first event and excludes events at or after its closing instant. The batch waits until the window closes and every member's delay has elapsed. Three events at 10:00, 10:02 and 10:04 with five-minute windows and delays first qualify at 10:09. If the middle event was read, the digest contains only the first and last. A minimum interval applies after an acceptance in the same series. Group membership includes tenant, audience kind, recipient, locale, group key, channel and exact route. Omit `group` to send individually.

The inbox groups independently by `groupBy`. Set `inbox.required` to retain mandatory entries when a type is off. `enabledByDefault` controls initial inbox or external channel choices. A master switch preserves individual choices. Turning off an external channel cancels queued deliveries permanently. Restoring it applies to new events. An opt-out during an in-flight request prevents a later retry after a confirmed rejection.

By default, reading, resolving, dismissing or retiring an item stops its queued deliveries. Set `stopOn` per channel to choose these signals, add `seen` or application signals, or pass an empty list for notices that must always arrive. See [what stops a delivery](inbox.md#choose-what-stops-a-delivery). A channel can return `null` before sending, for example after an application lookup. The accepted event payload is a snapshot. All checks of current access and business state remain application responsibilities.

## Dispatch and uncertainty

Run `await garden.dispatchDue(25)` in the application's scheduled job. The result contains one report per processed batch with attempts, status and any exception available to this invocation. Provider exceptions are never persisted. Inspect `deliveries(target, filter)` for durable per-item results.

| Status | Meaning |
| --- | --- |
| `pending` | Waiting for the window, delay, retry or scheduler |
| `sending` | A dispatcher has claimed the batch |
| `accepted` | An adapter accepted the post. This gives no read or device-delivery guarantee. |
| `unknown` | The result was ambiguous or the dispatcher failed after claiming the batch. No automatic replay. |
| `failed` | Rendering failed, an error was permanent or safe retries were exhausted |
| `cancelled` | A read, resolution, opt-out or veto suppressed this delivery |

Adapter exceptions default to `unknown`. Supply `classifyError(error, route)` returning `"permanent"` or `"transient"` only for confirmed rejections. Safe retries start at `retryDelayMs` (default 30 seconds), double with a one-day ceiling and stop after `maxAttempts` (default three total). An abandoned claim moves to `unknown` on a later dispatch after `sendingTimeoutMs` (default five minutes). Set provider timeouts shorter than this. Confirm a known result with `confirmOutcome(batchId, { status: "accepted", messageId })` or `{ status: "failed" }`. The wrapper never resends an ambiguous delivery on its own.

## Optional feedback and actions

Return a Chat SDK card, a postable object, plain text or another adapter-supported message from a channel renderer. An unsupported native object falls back to its text. For browser notifications, register `createWebPushAdapter` from [@juvojustin/chat-adapter-web-push](https://github.com/JUVOJustin/web-push) on the same bot. Supply a resolver mapping each opaque device ID to a push subscription. The adapter uses [@juvojustin/web-push](https://github.com/JUVOJustin/web-push) to send. A native browser template can use the following shape. The [upcoming replacement fields](digests.md#choose-channels-that-fit-summaries) require newer packages than the installation example.

```ts
import { webPushNotification } from "@juvojustin/chat-adapter-web-push";

const browser = {
  render: ({ data, deliveryId }) =>
    webPushNotification({
      id: deliveryId,
      title: "Greenhouse",
      body: data.plant,
      href: "/garden",
    }),
};
```

Authenticate and map incoming provider events in the host. For a digest, the app decides which members an event concerns. A call to `recordFeedback(target, { id, deliveryId, actorId, kind, details })` stores one observation per tenant-scoped feedback ID. For shared actions use the actual actor ID. `feedback(target, deliveryId)` returns the history. The optional `onFeedback` callback runs after the first successful insert. A failing callback leaves the observation in storage. The host owns any further processing. No observation marks an item as read or resolves it automatically.
