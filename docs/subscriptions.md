# Subscriptions

An application defines the meaning of each subscription and which people are eligible. The library stores each person's choices, resolves recipients and applies those choices to the queue. Opening a profile or saving a preference never grants membership.

## Define the catalog

Give `createNotifications` or `withNotifications` a `catalog` alongside `types` and `groups`. The following example assumes the registered types `sprout` and `transplant` both declare an inbox and a `mail` channel.

```ts
import type { SubscriptionCatalog } from "@juvojustin/notifications";

const catalog = {
  channels: [
    {
      id: "inbox",
      label: (locale) => (locale === "de" ? "Postfach" : "Inbox"),
    },
    { id: "mail", label: "E-Mail" },
  ],
  subscriptions: [
    {
      id: "plants",
      types: ["sprout", "transplant"],
      label: (locale) => (locale === "de" ? "Jungpflanzen" : "Seedlings"),
      description: (locale) =>
        locale === "de"
          ? "Wenn Setzlinge bereit zum Umtopfen sind."
          : "When seedlings are ready to transplant.",
      enabledByDefault: true,
      channels: { mail: { enabledByDefault: false } },
    },
  ],
} satisfies SubscriptionCatalog;
```

A subscription can cover many types. A type has at most one subscription, so a person has one switch for that type in a given context. Use [scheduled summaries](digests.md) to combine deliveries across subscriptions at fixed times. The UI shows the union of each row's available channels. Selection for a single type only includes channels it supports. Supply a label for each available channel. Labels, descriptions and group names accept strings or synchronous translation functions. Keep IDs stable across translations and deployments.

A default switch is on unless the app opts out. Per-channel defaults inherit the type defaults. For a common row, an off default wins if types disagree. Use the subscription's channel rules to override this. `required` locks a setting on. A required inbox or channel also locks its parent switch. People can still edit the other channels. Pausing an optional subscription retains the channel choices so they can be restored. An active row with no selected channels produces no recipients.

## Store the profile

```ts
const team = notifications.forTenant("garden");
const preferences = team.subscriptions("orchard");
const initial = await preferences.matrix("fern", "de");
const updated = await preferences.update(
  "fern",
  {
    subscription: "plants",
    channel: "mail",
    enabled: true,
  },
  "de"
);
```

Omit `channel` to change the whole subscription. Pass an array of changes for one validated, atomic save. Invalid channels and attempts to turn a required switch off fail before applying any changes. The returned matrix is the complete saved profile. It contains display labels and flags, with no user IDs, routing data or subscription endpoints.

The application must derive the tenant, context and person from an authenticated session. It must authorize the requested subscription and expose only permitted settings. `matrix` returns every row declared in this catalog, including choices that can be configured before membership. An application can create a scoped wrapper over the same Chat instance with its own permitted catalog. Never take the notification target directly from a browser form.

For channels with selectable [summary intervals](digests.md#save-a-personal-interval), call `preferences.update("fern", { channel: "mail", intervalMinutes: 60 }, "de")`. The selection applies across topics for this person and context. It can be saved in the same array as subscription edits. The matrix includes the selected interval and allowed choices under each configurable channel's `digest` field.

## Resolve recipients

There are two explicit ways to provide eligibility. Use either one for a given call.

**Current application selection.** Pass the people eligible for this event. An empty array always selects nobody, even when stored members exist. Passing an explicit `users: undefined` fails to avoid broadening a missing eligibility result to the entire directory.

```ts
const users = [
  {
    id: "fern",
    locale: "de",
    routes: {
      mail: [{ adapter: "record", threadId: "record:fern" }],
    },
  },
];
const selected = await preferences.subscribers({ type: "sprout", users });
await preferences.notify({
  eventId: "garden-41",
  type: "sprout",
  data: "Basil",
  users,
});
```

**Stored membership.** Store the eligible people for one subscription and context. This includes users who have never saved a setting. The library can therefore resolve default-on subscriptions. Call `removeMembers` when eligibility ends.

```ts
await preferences.upsertMembers("plants", users);
const selected = await preferences.subscribers({
  subscription: "plants",
  channel: "mail",
});
await preferences.notify({
  eventId: "garden-42",
  type: "sprout",
  data: "Mint",
});
await preferences.removeMembers("plants", ["fern"]);
```

`upsertMembers` adds or replaces the person's locale and routing snapshot. It leaves other members and personal settings unchanged. Removal cancels waiting notifications for that person, subscription and context. A later addition retains the saved choices. Changes to stored routes apply to new events. Use opaque IDs that your adapter can recheck at delivery time. The application owns the lifecycle of addresses, device registrations and permissions.

`subscribers` accepts exactly one of `type` or `subscription`, an optional channel filter and optional `users`. It returns IDs, locale, enabled channel names and just the selected routes. A person can be subscribed before registering a device. External delivery requires a route. The selectors report choices independently of whether a device or transport is available.

## Send safely

`preferences.notify` with omitted `users` loads the subscription's stored members. With explicit `users` it uses exactly those candidates. In contrast, the original `team.notify` only addresses explicit recipients. For mapped types it applies the default context's subscription choices. Calling `team.notify` without `users` never sends to a directory. Supply `users: []` when a scoped event should reach shared destinations alone. Personal choices never veto an explicitly addressed shared target.

Recipient selection and scheduling use the same tenant revision. An opt-out that wins a concurrent write is reflected on retry. An identical directory event replay returns its original receipt, including after members change. Event IDs are unique across contexts within a tenant. Include the context in your event ID if business identifiers are local to a context. The inbox belongs to the person across contexts. Delivery groups stay within a single context.

## Upgrade from 0.1.0

Apply `migrate(db)` before activating the new catalog. Migration `0002_subscriptions.sql` adds tables for membership, choices and links from new personal items to a subscription. Existing events, inbox items, Chat state and deliveries are preserved. Older type-level choices remain defaults until explicitly replaced. When combining types, an existing opt-out takes precedence over an opt-in. The default context can also cancel pending jobs from before the catalog existed.

For registered types, `getPreference` and `setPreference` operate on the corresponding default-context subscription. An edit then affects all types in that subscription. Types outside the catalog continue to use their existing independent settings. Drain older workers before enabling new subscriptions. Version 0.1 rejects an unknown migration ledger and cannot enforce the new choices.

See the [working example](https://github.com/JUVOJustin/notifications/blob/main/examples/subscriptions.mjs) and [headless preference store](preferences.md).
