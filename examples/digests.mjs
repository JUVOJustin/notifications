import assert from "node:assert/strict";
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

const record = recordingAdapter();
const at = (hours, minutes) => Date.UTC(2026, 4, 1, hours, minutes);
const label = (time) => new Date(time).toISOString().slice(11, 16);
let now = at(10, 7);

const type = (id) =>
  defineNotification({
    id,
    parse: String,
    inbox: { render: ({ data }) => ({ title: data }) },
    channels: { mail: { render: ({ data }) => data } },
  });

const app = await createNotifications({
  db,
  now: () => now,
  types: [type("sprout"), type("harvest")],
  digests: [
    {
      channel: "mail",
      intervalMinutes: 15,
      choices: [0, 15, 60],
      render: ({ startsAt, endsAt, entries }) =>
        `${label(startsAt)}–${label(endsAt)} · ${entries.map(({ post }) => post).join(" / ")}`,
    },
  ],
  catalog: {
    channels: [
      { id: "inbox", label: "Inbox" },
      { id: "mail", label: "Email" },
    ],
    subscriptions: [
      { id: "seeds", types: ["sprout"], label: "Seedlings" },
      { id: "crops", types: ["harvest"], label: "Harvest" },
    ],
  },
  chat: { userName: "Example garden", adapters: { record }, logger: "silent" },
});

try {
  const team = app.forTenant("garden");
  const profile = team.subscriptions("orchard");

  const people = ["fern", "cedar"].map((id) => ({
    id,
    routes: { mail: [{ adapter: "record", threadId: `record:${id}` }] },
  }));

  await profile.upsertMembers("seeds", people);
  await profile.upsertMembers("crops", people);
  await profile.update("cedar", { channel: "mail", intervalMinutes: 60 });

  await profile.notify({
    type: "sprout",
    eventId: "seed-1",
    data: "Mint sprouted",
  });
  now = at(10, 13);
  await profile.notify({
    type: "harvest",
    eventId: "crop-1",
    data: "Pick pears",
  });
  assert.equal(await team.inbox("fern").unreadCount(), 2);
  assert.deepEqual(await team.dispatchDue(), []);

  // The host's scheduled job invokes dispatchDue. This example advances a local clock.
  now = at(10, 15);
  await team.dispatchDue();
  assert.equal(record.posts.length, 1);
  now = at(10, 16);
  await profile.notify({
    type: "sprout",
    eventId: "seed-2",
    data: "Basil sprouted",
  });
  now = at(10, 30);
  await team.dispatchDue();
  now = at(10, 45);
  assert.deepEqual(await team.dispatchDue(), []);
  now = at(11, 0);
  await team.dispatchDue();
  assert.deepEqual(await team.dispatchDue(), []);

  const summaries = record.posts.map(
    ({ threadId, message }) => `${threadId}  ${message}`
  );

  assert.deepEqual(summaries, [
    "record:fern  10:00–10:15 · Mint sprouted / Pick pears",
    "record:fern  10:15–10:30 · Basil sprouted",
    "record:cedar  10:00–11:00 · Mint sprouted / Pick pears / Basil sprouted",
  ]);
  process.stdout.write(`${summaries.join("\n")}\n`);
} finally {
  await app.close();
  connection.close();
}
