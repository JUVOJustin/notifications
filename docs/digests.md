# Scheduled summaries

Send one message per destination at a fixed interval, even when notifications come from different types, subscriptions or entities. The inbox still receives each item as it arrives. Enable summaries separately for each external channel. For example, collect mail every 15 minutes while chat posts keep their normal delivery rules.

## Choose channels that fit summaries

Use summaries for email and chat channels such as Slack or Teams. Keep browser push immediate so each alert can open the relevant record. For repeated updates, the upcoming [Web Push release](https://github.com/JUVOJustin/web-push/pull/10) supports an opaque `collapseKey` shared by the push service's readable `Topic` header and the browser's `tag`. The application supplies the count, destination and optional `silent` flag. Update the service worker first for count display and silencing. Web Push 0.1.1 and its adapter 0.1.0 lack these features.

In this unreleased version of Notifications, set `onPushDigestWarning: (message) => console.warn(message)` in development to log a warning after a scheduled summary is reserved for an adapter declaring `deliveryKind: "push"`. The upcoming Web Push adapter declares this marker. The warning defaults to off and runs at most once per runtime, channel and adapter registration across tenants. Delivery never waits for the callback. Thrown errors and rejected promises do not interrupt delivery.

## Configure a channel

Pass `digests` to `createNotifications` or `withNotifications`. This example assumes that every mail template returns plain text.

```ts
import type { DigestDefinition } from "@juvojustin/notifications";

const digests = [
  {
    channel: "mail",
    intervalMinutes: 15,
    choices: [0, 15, 60],
    render: ({ entries, locale }) => {
      const title = locale === "de" ? "Im Garten" : "In the garden";
      const lines = entries.map(({ post }) => post);
      return [title, ...lines].join("\n");
    },
  },
] satisfies DigestDefinition[];
```

- Omit `choices` to set one fixed schedule. For hourly delivery set `intervalMinutes: 60`.
- Offer at least two distinct whole minutes in `choices`, including the default. Zero restores the channel's normal rules for new events. Use zero as the default to let people opt in.
- Active summaries collect every eligible delivery on that channel. They take precedence over a type's entity group, its window and its minimum interval. To keep an urgent type on its own schedule, set `digest: false` on that type's channel. Delays and read rules still apply.
- Each tenant, subscription context, audience kind, recipient, language, channel, adapter, destination and interval has a separate summary. Shared targets use the application's default. Personal edits never affect shared posts.

The application owns the content. The channel renderer runs once per surviving entry on each attempt and may return `null` to omit it. The summary renderer receives `entries` in event order, including each `type`, `eventId`, `deliveryId` and rendered `post`. It also receives the target, locale, channel, route, tenant, batch ID and window. Return one Chat SDK post, including an adapter-native object where supported, or `null` to cancel the whole summary. Account for the provider's size limit, for example by linking to a complete list after the first few lines.

## Choose the delivery time

Windows align to multiples of the interval since the UTC epoch. A quarter-hour schedule closes at :00, :15, :30 and :45 every hour. Each notification joins the first boundary after arrival that also respects its full `delayMs`.

| Received | Minimum delay | First quarter-hour summary | First hourly summary |
| -------- | ------------- | -------------------------- | -------------------- |
| 10:07    | None          | 10:15                      | 11:00                |
| 10:10    | 5 minutes     | 10:15                      | 11:00                |
| 10:14    | 5 minutes     | 10:30                      | 11:00                |
| 10:15    | None          | 10:30                      | 11:00                |

A late arrival never pushes earlier items into a later window. The renderer's `startsAt` and `endsAt` are epoch milliseconds for the scheduled window. An entry with a minimum delay can have arrived before `startsAt`. Format the timestamps in the recipient's time zone in your template.

Run `await notifications.forTenant("garden").dispatchDue(25)` periodically from your scheduler, for example once a minute per tenant. A boundary sets the earliest dispatch time. A late job processes overdue windows separately, up to its batch limit. Empty windows create no work. A window with just one remaining item still uses the summary renderer.

By default, reading, resolving, dismissing or retiring a personal item before dispatch removes it from the summary. A type's channel chooses these signals with [`stopOn`](inbox.md#choose-what-stops-a-delivery). Opted-out destinations and removed memberships always cancel their queued deliveries. If all items drop out, the adapter receives no message.

## Save a personal interval

```ts
const profile = notifications.forTenant("garden").subscriptions("orchard");
const matrix = await profile.update(
  "fern",
  { channel: "mail", intervalMinutes: 60 },
  "de"
);
```

The choice applies to new events in this context, across subscriptions. Previously queued items keep their original windows. For a profile with a [catalog](subscriptions.md), only channels with a registered summary and configured `choices` expose `digest.choices` and `digest.intervalMinutes` in `matrix.channels`; other channels have no `digest` field. Wire the [headless profile](preferences.md) to the same authenticated update method. You can save the interval and a topic change together in an array. A retired choice falls back to the current default for new events.

## Inspect and upgrade

Use `deliveries(target)` to see the individual results. Members of a summary share a `batchId`. Each scheduled delivery has a `digest` with `intervalMinutes`, `startsAt` and `endsAt`. Safe retries may change `dueAt` while retaining this original window. [Normal delivery guarantees](delivery.md#dispatch-and-uncertainty) apply, including no automatic replay of ambiguous sends.

Apply [migration 0003](storage.md#upgrade-from-020) before using this version. Keep channel and summary renderers available until their queued work drains. From a repository checkout run `pnpm run demo:digests` to compare quarter-hour and hourly delivery with a simulated clock and a recording adapter.
