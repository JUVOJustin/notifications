import { expect, test } from "@playwright/test";

import { garden } from "./garden.js";
import { setup } from "./harness.js";

const profile = {
  ...garden,
  channels: [
    { id: "inbox", label: "Inbox" },
    {
      id: "mail",
      label: "Email",
      digest: { intervalMinutes: 15, choices: [0, 15, 60] },
    },
    {
      id: "push",
      label: "Browser",
      digest: { intervalMinutes: 1, choices: [1, 45] },
    },
  ],
};

test("keeps per-channel intervals legible and read-only in a narrow profile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 680 });
  const panel = await setup(page, profile);
  await panel.evaluate((node) => {
    node.setAttribute("dir", "rtl");
    node.setAttribute("lang", "de");
    node.setAttribute("layout", "compact");
  });
  const group = panel.getByRole("group", { name: "Zusammenfassungen" });
  await expect(group.getByRole("combobox")).toHaveCount(2);
  const mail = group.getByRole("combobox", { name: "Email" });
  const push = group.getByRole("combobox", { name: "Browser" });
  await expect(mail).toBeDisabled();
  await expect(push).toBeDisabled();
  await expect(mail.locator("option")).toHaveText([
    "Ohne Zusammenfassung",
    "Alle 15 Minuten",
    "Stündlich",
  ]);
  await expect(push.locator("option")).toHaveText([
    "Jede Minute",
    "Alle 45 Minuten",
  ]);
  await expect(
    panel.getByRole("switch", { name: "Seedlings · Aktiv" })
  ).toBeEnabled();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
  ).toBe(true);
});

test("restores the saved interval and keyboard focus after a rejected change", async ({
  page,
}) => {
  const panel = await setup(page, profile);
  await page.evaluate(() => {
    const view = document.querySelector("notification-preferences");

    if (view) {
      view.labels = {
        digestInterval: (minutes) => (minutes ? `${minutes} min` : "Regular"),
      };
      view.saveDigest = () => Promise.reject(new Error("Private server error"));
    }
  });
  const mail = panel.getByRole("combobox", { name: "Email" });
  await mail.focus();
  await mail.selectOption({ label: "Regular" });
  await expect(panel.getByRole("status")).toHaveText(
    "Couldn’t save your change. Please try again."
  );
  await expect(mail).toBeFocused();
  await expect(mail).toHaveValue("15");
  await expect(panel.getByRole("combobox", { name: "Browser" })).toHaveValue(
    "1"
  );
  await expect(panel).not.toContainText("Private server error");
  await expect(panel).not.toHaveAttribute("data-last-digest");
  await panel.evaluate((node) => node.setAttribute("disabled", ""));
  await expect(mail).toBeDisabled();
});

test("one digest save locks the whole profile and cannot replace a different user's settings", async ({
  page,
}) => {
  const panel = await setup(page, profile);
  await page.evaluate(() => {
    const view = document.querySelector("notification-preferences");

    if (view?.matrix) {
      const old = view.matrix;
      view.saveDigest = () => {
        const { promise, resolve } = Promise.withResolvers<typeof old>();
        window.addEventListener("finish", () => resolve(old), { once: true });

        return promise;
      };
    }
  });
  const mail = panel.getByRole("combobox", { name: "Email" });
  await mail.selectOption({ label: "Hourly" });
  await expect(panel.getByRole("status")).toHaveText("Saving changes…");
  await expect(mail).toBeDisabled();
  const other = panel.getByRole("combobox", { name: "Browser" });
  await expect(other).toBeDisabled();
  const inbox = panel.getByRole("checkbox", { name: "Seedlings · Inbox" });
  await expect(inbox).toBeDisabled();
  await inbox.press("Space");
  await expect(inbox).toBeChecked();
  await expect(panel).not.toHaveAttribute("data-last");
  await page.evaluate((snapshot) => {
    const view = document.querySelector("notification-preferences");

    if (view) {
      view.matrix = snapshot;
      window.dispatchEvent(new Event("finish"));
    }
  }, garden);
  await expect(panel.getByRole("combobox")).toHaveCount(0);
  await expect(panel.getByRole("status")).toHaveText(
    "Changes are saved automatically."
  );
  await expect(panel).not.toHaveAttribute("data-last-digest");
});
