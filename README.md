# Notifications

Add a personal inbox and scheduled outbound delivery to an existing application. One event can target people and shared Chat SDK destinations independently. Use a single application database for the queue, inbox, preferences and, if needed, Chat SDK state.

## Install

Install [Notifications from npm](https://www.npmjs.com/package/@juvojustin/notifications) in your application.

```sh
npm install @juvojustin/notifications@0.5.0
```

For browser delivery via [Web Push and its Chat SDK adapter](https://github.com/JUVOJustin/web-push#install-from-npm), install the following packages together. If your application already has a compatible Chat SDK instance, [reuse it](#use-your-own-chat-instance).

```sh
npm install @juvojustin/notifications@0.5.0 @juvojustin/web-push@0.1.1 @juvojustin/chat-adapter-web-push@0.1.0 chat@4.48.0
```

You can also download the [0.5.0 release archive](https://github.com/JUVOJustin/notifications/releases/download/v0.5.0/juvojustin-notifications-0.5.0.tgz) and run `pnpm add ./juvojustin-notifications-0.5.0.tgz`.

The ESM package includes TypeScript declarations, [Chat SDK](https://chat-sdk.dev/), versioned SQL migrations and an in-memory recording adapter. The application supplies authentication, authorization, eligible people, templates, translations, Chat SDK adapters and a scheduler. There is no background process or HTTP server to run.

## Scheduled summaries

Collect messages across topics for each recipient on email or chat channels. For example, send one email at each quarter hour or on the hour while keeping the inbox immediate. Do not schedule summaries for browser push: keep push immediate and use replacement with a collapse key and optional silencing from [Web Push](https://github.com/JUVOJustin/web-push/tree/main/packages/web-push#replace-instead-of-stacking). Pass `digests` to `createNotifications` or `withNotifications`. This example combines text-only mail templates.

```ts
import type { DigestDefinition } from "@juvojustin/notifications";

const digests = [
  {
    channel: "mail",
    intervalMinutes: 15,
    choices: [0, 15, 60],
    render: ({ entries }) => entries.map(({ post }) => post).join("\n"),
  },
] satisfies DigestDefinition[];
```

Omit `choices` for a fixed schedule. Zero restores usual delivery for new events. The application runs `dispatchDue()` periodically. Empty summaries are skipped. [See how delays, read signals and personal schedules interact](docs/digests.md), or run `pnpm run demo:digests` in a checkout.

## Subscriptions and user profiles

Declare a subscription for one or more notification types. Store the eligible members or pass a fresh list for each event. People can pause a subscription without losing their individual channel choices. A scoped send with no `users` reads the stored members. An explicit empty list always selects nobody.

```ts
const profile = notifications.forTenant("garden").subscriptions("orchard");
const matrix = await profile.matrix("fern", "de");
const subscribers = await profile.subscribers({ type: "sprout" });
await profile.notify({ eventId: "mint-7", type: "sprout", data: "Mint" });
```

Read [catalog setup, membership and upgrades](docs/subscriptions.md) before enabling subscriptions. The [headless preference store](docs/preferences.md) under `@juvojustin/notifications/preferences` lets your own controls edit subscriptions and digest intervals. The guide includes an example using React and UI SDK. Layout and styling belong to the application.

**Upgrade note.** Version 0.4.0 replaces the optional `/elements` entry point with `/preferences`. Version 0.3.0 still includes the original Web Components. [Download the 0.3.0 offline demo](https://github.com/JUVOJustin/notifications/releases/download/v0.3.0/profile.html).

## Try it locally

This example uses Node.js 24 and an in-memory SQLite database. All targets are fictional. The recording adapter makes no network requests.

```js
import { DatabaseSync } from "node:sqlite";

import {
  createNotifications,
  defineNotification,
} from "@juvojustin/notifications";
import { migrate } from "@juvojustin/notifications/migrations";
import { sqlite } from "@juvojustin/notifications/sqlite";
import { recordingAdapter } from "@juvojustin/notifications/testing";

const connection = new DatabaseSync(":memory:");
const db = sqlite(connection);
await migrate(db);

const sprout = defineNotification({
  id: "sprout",
  parse(value) {
    if (typeof value !== "string") throw new TypeError("Expected a plant name");
    return value;
  },
  inbox: {
    render: ({ data }) => ({ title: data, url: "/garden" }),
  },
  channels: {
    mail: {
      delayMs: 300_000,
      render: ({ data, locale }) =>
        locale === "de"
          ? `Neu im Garten: ${data}`
          : `New in the garden: ${data}`,
    },
  },
});

const record = recordingAdapter();
const notifications = await createNotifications({
  db,
  types: [sprout],
  chat: { userName: "Garden", adapters: { record } },
});

const garden = notifications.forTenant("garden");
const receipt = await garden.notify({
  type: "sprout",
  eventId: "sprout-1",
  data: "Basil",
  users: [
    {
      id: "fern",
      locale: "de",
      routes: { mail: [{ adapter: "record", threadId: "record:fern" }] },
    },
  ],
});

const inbox = garden.inbox("fern");
const { items } = await inbox.list();
await inbox.markRead(items.map((item) => item.id));
await garden.dispatchDue();
await notifications.close();
connection.close();
```

A user who reads the item within five minutes skips the pending mail. Call `markRead` only for items the application considers read. `receipt.items` also contains the IDs of personal items with no visible inbox entry, so a separate inbox can send the same signal. In production, keep the database durable and run `dispatchDue` periodically for each tenant. [Try the complete offline example](examples/garden.mjs).

## Use your own Chat instance

```ts
import { withNotifications } from "@juvojustin/notifications";

const notifications = withNotifications(initializedChat, {
  db,
  types: [sprout],
});
```

The wrapper borrows an initialized Chat instance. The caller retains its lifecycle, state, handlers and webhook setup. Every external route goes through the registered adapter's `postMessage` or `postObject`. The wrapper does not load chat history, create chat sessions or subscribe threads for ordinary outbound deliveries.

`createNotifications` initializes a new Chat instance with the supplied `chat` options. It uses `chat.state` if present. Otherwise it creates a [SQL state adapter](docs/storage.md) in the same database. Call `close()` on the owned instance at shutdown. The host retains its database connection.

## Choose a database

| Environment | Import | Host provides |
| --- | --- | --- |
| Node.js 22.18+ and 24 | `@juvojustin/notifications/sqlite` | A `node:sqlite` DatabaseSync |
| Node.js, Vercel Node Functions, compatible Workers | `@juvojustin/notifications/postgres` | A pg-compatible pool |
| Cloudflare Workers with `nodejs_compat` | `@juvojustin/notifications/d1` | A D1 binding |

Only the SQLite subpath imports `node:sqlite` types. Chat SDK requires Node APIs. Use the Node runtime for Vercel Functions. The Worker test suite runs against local D1 in workerd with Node compatibility. Read [storage and deployment](docs/storage.md) before the first deployment.

## Integrate

- [Delivery rules](docs/delivery.md) cover grouping across types, shared targets, read suppression, retries, status, feedback and Web Push.
- Call `getPreference(userId, type)` or `setPreference(userId, { type, channel, enabled })` on a scoped instance. Omit `channel` to toggle the type. A required inbox stays enabled.
- `inbox(userId)` lists, counts and groups personal items and records when they were seen, read, resolved, dismissed or restored. `retire({ eventIds, groupKeys, users })` removes items whose source is gone. See the [personal inbox](docs/inbox.md).
- `deliveries({ kind: "user", id }, { eventId, status, limit })` exposes individual results. Shared targets use `kind: "shared"`. The two audiences never share personal read state.

## Development

Use Node.js 24, the pnpm version pinned in `package.json` and GNU `timeout`. Run `pnpm install --frozen-lockfile`, `pnpm exec playwright install --with-deps chromium` and `pnpm run verify`. Verification covers lint, formatting, strict TypeScript, SQLite with a coverage floor of 95 % of lines and 90 % of branches, local workerd, Chromium, offline examples and a package inspection with a dry run. Use `pnpm exec playwright install --with-deps chromium firefox webkit` and `pnpm run test:browser:all` to run the full browser suite locally. Commands have 60–90 second test or archive limits, with 160 seconds for the three-engine suite. CI also runs PostgreSQL in a temporary cluster on a private Unix socket. Run `bash scripts/test-postgres.sh` with local PostgreSQL binaries and `pg_config` or point `POSTGRES_BIN` at their directory. Use `pnpm run demo` for the offline delivery example and `pnpm run demo:profile` to generate `artifacts/profile.html`. The profile uses fictional settings generated by the SQLite example and works offline.

## Releases

Update the version in `package.json` on `main`, then publish a GitHub Release from the tag `vX.Y.Z` at that commit. Mark a prerelease such as `0.5.0-beta.1` as a prerelease to publish it under the npm `next` tag. Stable releases use `latest`. The [release workflow](.github/workflows/release.yml) reruns the full verification, packs the library, installs the tarball into an empty consumer project and publishes that same tarball with provenance. It then attaches the tarball and the offline demo to the release.

The npm package owner configures the GitHub Actions trusted publisher for `JUVOJustin/notifications`, workflow `release.yml`. No npm token is stored in the repository. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)

[MIT](LICENSE)
