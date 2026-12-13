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

const minute = 60_000;
let now = 0;
const record = recordingAdapter();

const configuration = {
  db,
  now: () => now,
  types: [
    defineNotification({
      id: "sprout",
      parse: String,
      inbox: {
        render: ({ data }) => ({ title: data }),
        groupBy: () => "greenhouse",
      },
      channels: {
        mail: {
          delayMs: 5 * minute,
          group: { id: "updates", key: () => "greenhouse" },
          render: ({ data }) => data,
        },
      },
    }),
  ],
  groups: [
    {
      id: "updates",
      channel: "mail",
      windowMs: 5 * minute,
      render: ({ entries }) => entries.map((entry) => entry.post).join(", "),
    },
  ],
  chat: { userName: "Example garden", adapters: { record }, logger: "silent" },
};

const notifications = await createNotifications(configuration);
const garden = notifications.forTenant("demo");

const notify = (plant) =>
  garden.notify({
    eventId: plant,
    type: "sprout",
    data: plant,
    users: [
      {
        id: "fern",
        routes: { mail: [{ adapter: "record", threadId: "record:fern" }] },
      },
    ],
  });

try {
  await notify("Basil");
  now = 2 * minute;
  const second = await notify("Thyme");
  now = 4 * minute;
  await notify("Mint");
  await garden.inbox("fern").markRead(second.items.map((item) => item.id));
  now = 8 * minute;
  assert.deepEqual(await garden.dispatchDue(), []);
  now = 9 * minute;
  await garden.dispatchDue();
  assert.deepEqual(record.posts, [
    { threadId: "record:fern", kind: "message", message: "Basil, Mint" },
  ]);
  process.stdout.write(
    "One digest at 10:09. Only Basil and Mint were unread. No external messages sent.\n"
  );
} finally {
  await notifications.close();
  connection.close();
}
