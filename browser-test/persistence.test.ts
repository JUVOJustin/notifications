import { DatabaseSync } from "node:sqlite";

import { expect, test } from "@playwright/test";

import type { PreferenceChange, SavePreference } from "../src/elements.js";
import { createNotifications, defineNotification } from "../src/index.js";
import { migrate } from "../src/migrations.js";
import { sqlite } from "../src/sqlite.js";
import { recordingAdapter } from "../src/testing.js";
import { setup } from "./harness.js";

declare const saveMyPreference: SavePreference;

test("persists profile changes and cancels an already queued delivery without losing the inbox", async ({
  page,
}) => {
  const connection = new DatabaseSync(":memory:");
  const db = sqlite(connection);
  await migrate(db);
  const record = recordingAdapter();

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
    catalog: {
      channels: [
        { id: "inbox", label: "Inbox" },
        { id: "mail", label: "Email" },
      ],
      subscriptions: [{ id: "plants", label: "Seedlings", types: ["seed"] }],
    },
  });

  try {
    const profile = app.subscriptions("garden");
    await profile.upsertMembers("plants", [
      {
        id: "fern",
        routes: { mail: [{ adapter: "record", threadId: "record:fern" }] },
      },
    ]);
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
