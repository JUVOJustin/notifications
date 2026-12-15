import { DatabaseSync } from "node:sqlite";

import type {
  DigestChange,
  PreferenceChange,
  SaveDigest,
  SavePreference,
} from "@juvojustin/notifications/preferences";
import { expect, test } from "@playwright/test";

import { createNotifications, defineNotification } from "../src/index.js";
import { migrate } from "../src/migrations.js";
import { sqlite } from "../src/sqlite.js";
import { recordingAdapter } from "../src/testing.js";
import { setup } from "./harness.js";

declare const saveMyPreference: SavePreference;
declare const saveMyDigest: SaveDigest;

const createGarden = async (connection: DatabaseSync) => {
  const db = sqlite(connection);
  await migrate(db);
  const record = recordingAdapter();
  const clock = { minute: 7 };

  const type = defineNotification({
    id: "seed",
    parse: String,
    inbox: { render: ({ data }) => ({ title: data }) },
    channels: { mail: { render: ({ data }) => data } },
  });

  const app = await createNotifications({
    db,
    chat: {
      userName: "Example garden",
      adapters: { record },
      logger: "silent",
    },
    types: [type],
    now: () => clock.minute * 60_000,
    digests: [
      {
        channel: "mail",
        intervalMinutes: 0,
        choices: [0, 15, 60],
        render: ({ entries }) => entries.map(({ post }) => post).join(", "),
      },
    ],
    catalog: {
      channels: [
        { id: "inbox", label: "Inbox" },
        { id: "mail", label: "Email" },
      ],
      subscriptions: [{ id: "plants", label: "Seedlings", types: ["seed"] }],
    },
  });

  const profile = app.subscriptions("garden");
  await profile.upsertMembers("plants", [
    {
      id: "fern",
      routes: { mail: [{ adapter: "record", threadId: "record:fern" }] },
    },
  ]);

  return { app, profile, clock, record };
};

test("persists profile changes and cancels an already queued delivery without losing the inbox", async ({
  page,
}) => {
  const connection = new DatabaseSync(":memory:");
  const { app, profile, record } = await createGarden(connection);

  try {
    await profile.notify({ type: "seed", data: "Mint", eventId: "before" });
    await page.exposeFunction("saveMyPreference", (change: PreferenceChange) =>
      profile.update("fern", change)
    );
    const panel = await setup(page, await profile.matrix("fern"));
    await page.evaluate(() => {
      const view = document.querySelector("notification-preferences");

      if (!view) {
        throw new Error("Missing preference controls");
      }

      view.save = saveMyPreference;
    });
    const checkbox = panel.getByRole("checkbox", { name: "Seedlings · Email" });
    await expect(checkbox).toBeChecked();
    await checkbox.click();
    await expect(panel).toHaveAttribute("data-last", /mail/u);
    await expect(checkbox).not.toBeChecked();
    const snapshot = await profile.matrix("fern");
    expect(snapshot.subscriptions[0]?.channels[1]?.enabled).toBe(false);
    await profile.notify({ type: "seed", data: "Sage", eventId: "after" });
    await app.dispatchDue();
    expect(record.attempts).toHaveLength(0);
    expect(await app.inbox("fern").unreadCount()).toBe(2);
  } finally {
    await app.close();
    connection.close();
  }
});

test("an hourly profile selection survives a reload and combines the next two messages", async ({
  page,
}) => {
  const connection = new DatabaseSync(":memory:");
  const { app, profile, clock, record } = await createGarden(connection);

  try {
    await page.exposeFunction("saveMyDigest", (change: DigestChange) =>
      profile.update("fern", change)
    );
    const panel = await setup(page, await profile.matrix("fern"));
    const select = panel.getByRole("combobox", { name: "Email" });
    await expect(select).toBeDisabled();
    await page.evaluate(() => {
      const view = document.querySelector("notification-preferences");

      if (view) {
        view.saveDigest = saveMyDigest;
      }
    });
    await page.keyboard.press("Tab");
    await expect(select).toBeFocused();
    await select.selectOption({ label: "Hourly" });
    await expect(panel).toHaveAttribute(
      "data-last-digest",
      JSON.stringify({ channel: "mail", intervalMinutes: 60 })
    );
    await expect(panel).not.toHaveAttribute("data-last");
    await expect(select).toBeFocused();
    await expect(panel.getByRole("status")).toHaveText("Changes saved.");

    await setup(page, await profile.matrix("fern"));
    await expect(select).toHaveValue("60");
    await expect(
      panel.getByRole("checkbox", { name: "Seedlings · Email" })
    ).toBeChecked();
    await profile.notify({ type: "seed", data: "Mint", eventId: "before" });
    clock.minute = 15;
    await app.dispatchDue();
    expect(record.posts).toHaveLength(0);
    await profile.notify({ type: "seed", data: "Sage", eventId: "after" });
    clock.minute = 60;
    await app.dispatchDue();
    expect(record.posts).toEqual([
      { kind: "message", threadId: "record:fern", message: "Mint, Sage" },
    ]);
  } finally {
    await app.close();
    connection.close();
  }
});
