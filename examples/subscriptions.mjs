import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import {
  createNotifications,
  defineNotification,
} from "@juvojustin/notifications";
import { migrate } from "@juvojustin/notifications/migrations";
import { sqlite } from "@juvojustin/notifications/sqlite";
import { recordingAdapter } from "@juvojustin/notifications/testing";

const mail = { render: ({ data }) => data, delayMs: 300_000 };
const push = { render: ({ data }) => data };
const inbox = { render: ({ data }) => ({ title: data }) };

const types = [
  defineNotification({
    id: "sprout",
    parse: String,
    inbox,
    channels: { mail, push },
  }),
  defineNotification({
    id: "transplant",
    parse: String,
    inbox,
    channels: { mail, push },
  }),
  defineNotification({
    id: "water",
    parse: String,
    inbox,
    channels: { mail, push },
  }),
  defineNotification({
    id: "frost",
    parse: String,
    inbox: { ...inbox, required: true },
    channels: { mail, push },
  }),
  defineNotification({
    id: "harvest",
    parse: String,
    inbox,
    channels: { mail },
  }),
];

const catalog = {
  channels: [
    { id: "inbox", label: "Postfach" },
    { id: "mail", label: "E-Mail" },
    { id: "push", label: "Browser" },
  ],
  subscriptions: [
    {
      id: "plants",
      types: ["sprout", "transplant"],
      label: "Jungpflanzen",
      description: "Wenn ein Setzling bereit zum Umtopfen ist.",
      group: "Gewächshaus",
      channels: { mail: { enabledByDefault: false } },
    },
    {
      id: "water",
      types: ["water"],
      label: "Gießplan",
      description: "Wenn die Erde zu trocken ist.",
      group: "Gewächshaus",
      enabledByDefault: false,
      channels: { push: { enabledByDefault: false } },
    },
    {
      id: "frost",
      types: ["frost"],
      label: "Frostwarnungen",
      description: "Wenn es in der Nacht zu kalt für die Pflanzen wird.",
      group: "Gewächshaus",
      channels: { mail: { enabledByDefault: false } },
    },
    {
      id: "harvest",
      types: ["harvest"],
      label: "Erntekalender",
      description: "Freitags eine Übersicht über reifes Obst.",
      group: "Obstgarten",
      channels: { inbox: { enabledByDefault: false } },
    },
  ],
};

export const exampleMatrix = async () => {
  const connection = new DatabaseSync(":memory:");
  const db = sqlite(connection);
  await migrate(db);
  const record = recordingAdapter();

  const app = await createNotifications({
    db,
    types,
    catalog,
    digests: [
      {
        channel: "mail",
        intervalMinutes: 15,
        choices: [0, 15, 60],
        render: ({ entries }) => entries.map(({ post }) => post).join("\n"),
      },
    ],
    defaultLocale: "de",
    chat: {
      userName: "Example garden",
      adapters: { record },
      logger: "silent",
    },
  });

  try {
    const garden = app.forTenant("garden");
    const profile = garden.subscriptions("orchard");

    const gardeners = ["fern", "cedar"].map((id) => ({
      id,
      locale: "de",
      routes: {
        mail: [{ adapter: "record", threadId: `record:mail_${id}` }],
        push: [{ adapter: "record", threadId: `record:push_${id}` }],
      },
    }));

    await profile.upsertMembers("plants", gardeners);
    await profile.update("cedar", { subscription: "plants", enabled: false });
    const selected = await profile.subscribers({ type: "sprout" });
    assert.deepEqual(
      selected.map((member) => member.id),
      ["fern"]
    );

    const event = await profile.notify({
      type: "sprout",
      eventId: "mint-1",
      data: "Minze umtopfen",
    });

    assert.equal(event.items.length, 1);
    await garden.dispatchDue();
    assert.equal(record.posts.length, 1);
    assert.equal(record.posts[0].threadId, "record:push_fern");

    return await profile.matrix("fern", "de");
  } finally {
    await app.close();
    connection.close();
  }
};
