import { test, expect } from "@playwright/test";

import { garden } from "./garden.js";
import { setup } from "./harness.js";

test("groups topics, marks required options and leaves unavailable cells empty", async ({
  page,
}) => {
  const settings = await setup(page);
  await expect(
    settings.getByRole("table", { name: "Notification preferences" })
  ).toBeVisible();
  await expect(settings.getByRole("columnheader")).toHaveCount(5);
  await expect(
    settings.getByRole("switch", { name: "Frost warnings · Active" })
  ).toBeDisabled();
  await expect(
    settings.getByRole("checkbox", { name: "Frost warnings · Inbox" })
  ).toBeDisabled();
  await expect(
    settings.getByRole("checkbox", { name: "Harvest calendar · Browser" })
  ).toHaveCount(0);
});

test("supports native keyboard editing and restores focus after rendering", async ({
  page,
}) => {
  const settings = await setup(page);
  await page.keyboard.press("Tab");
  await expect(
    settings.getByRole("switch", { name: "Seedlings · Active" })
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  const mail = settings.getByRole("checkbox", { name: "Seedlings · Email" });
  await expect(mail).toBeFocused();
  await page.keyboard.press("Space");
  await expect(mail).toBeChecked();
  await expect(mail).toBeFocused();
  await expect(settings).toHaveAttribute(
    "data-last",
    JSON.stringify({ subscription: "sprouts", enabled: true, channel: "mail" })
  );
});

test("pausing a subscription retains its channel choices", async ({ page }) => {
  const settings = await setup(page);
  const master = settings.getByRole("switch", { name: "Seedlings · Active" });
  const inbox = settings.getByRole("checkbox", { name: "Seedlings · Inbox" });
  await master.press("Space");
  await expect(settings).toHaveAttribute(
    "data-last",
    JSON.stringify({ subscription: "sprouts", enabled: false })
  );
  await expect(inbox).toBeDisabled();
  await expect(inbox).toBeChecked();
  await master.press("Space");
  await expect(inbox).toBeEnabled();
  await expect(inbox).toBeChecked();
});

test("returns to the last snapshot on a failed save without exposing the exception", async ({
  page,
}) => {
  const settings = await setup(page);
  await page.evaluate(() => {
    const control = document.querySelector("notification-preferences");

    if (control) {
      control.lang = "de";
      control.labels = { failed: "Bitte erneut versuchen." };
      control.save = () => Promise.reject(new Error("Private server error"));
    }
  });
  const inbox = settings.getByRole("checkbox", { name: "Seedlings · Inbox" });
  await inbox.press("Space");
  await expect(settings.getByRole("status")).toHaveText(
    "Bitte erneut versuchen."
  );
  await expect(inbox).toBeChecked();
  await expect(inbox).toBeFocused();
  await expect(settings).not.toHaveAttribute("data-last");
  await expect(
    settings.getByRole("columnheader", { name: "Thema" })
  ).toBeVisible();
});

test("blocks overlapping saves and ignores responses for a replaced profile", async ({
  page,
}) => {
  const settings = await setup(page);
  await page.evaluate(() => {
    const control = document.querySelector("notification-preferences");

    if (control) {
      control.save = () => {
        const old = control.matrix;

        if (!old) {
          throw new Error("Missing snapshot");
        }

        const { promise, resolve } = Promise.withResolvers<typeof old>();
        window.addEventListener("finish", () => resolve(old), { once: true });

        return promise;
      };
    }
  });
  const mail = settings.getByRole("checkbox", { name: "Seedlings · Email" });
  await mail.press("Space");
  await expect(mail).toBeDisabled();
  await expect(settings.getByRole("status")).toHaveText("Saving changes…");
  await page.keyboard.press("Space");
  await expect(mail).toBeChecked();
  await page.evaluate(() => {
    const control = document.querySelector("notification-preferences");

    if (control) {
      control.matrix = { channels: [], subscriptions: [] };
      window.dispatchEvent(new Event("finish"));
    }
  });
  await expect(
    settings.getByText("There are no subscriptions available.")
  ).toBeVisible();
  await expect(settings).not.toHaveAttribute("data-last");
});

test("uses a compact layout based on the parent width and supports an explicit list", async ({
  page,
}) => {
  const settings = await setup(page);
  await settings.evaluate((node) => {
    node.style.inlineSize = "18rem";
  });
  await expect(settings.getByRole("columnheader")).toHaveCount(0);
  await expect(
    settings.locator("tbody").getByText("Email").first()
  ).toBeVisible();
  await expect(
    settings.getByRole("checkbox", { name: "Watering reminders · Email" })
  ).toBeDisabled();
  await settings.evaluate((node) => {
    node.style.inlineSize = "";
    node.setAttribute("layout", "list");
  });
  await expect(settings.getByRole("columnheader")).toHaveCount(0);
  await expect(settings.getByRole("switch")).toHaveCount(
    garden.subscriptions.length
  );
});

test("only shows the selected subscription and supports detached, read-only and loading views", async ({
  page,
}) => {
  await setup(page);
  const single = page.locator("notification-subscription");
  await page.evaluate(() => {
    const control = document.createElement("notification-subscription");
    control.setAttribute("subscription", "sprouts");
    document.body.append(control);
  });
  await expect(single.getByRole("status")).toHaveText("Loading preferences…");
  await page.evaluate((data) => {
    const control = document.querySelector("notification-subscription");

    if (control) {
      control.matrix = data;
    }
  }, garden);
  await expect(single.getByRole("switch")).toHaveCount(1);
  await expect(single.getByRole("switch")).toBeDisabled();
  await expect(single.getByRole("checkbox")).toHaveCount(3);
  await expect(single.getByRole("status")).toHaveText(
    "These settings are read-only."
  );
});

test("keeps literal text, long labels and RTL content within a small host", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 680 });
  const data = structuredClone(garden);
  const [row] = data.subscriptions;

  if (row) {
    row.label = "<strong>Sprouts</strong>";
    row.description = "Winter".repeat(75);
  }

  const settings = await setup(page, data);
  await settings.evaluate((node) => {
    node.setAttribute("dir", "rtl");
  });
  await expect(settings.locator("strong")).toHaveCount(0);
  await expect(settings.locator('th[scope="row"]').first()).toContainText(
    "<strong>Sprouts</strong>"
  );

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth
  );

  expect(overflow).toBe(false);
});

test("discloses saved channels in compact mode and keeps the editor open after saving", async ({
  page,
}) => {
  const settings = await setup(page);
  await settings.evaluate((node) => node.setAttribute("layout", "compact"));
  const button = settings.getByRole("button", { name: "Seedlings" });
  await expect(button).toHaveAccessibleDescription("Inbox, Browser");
  await button.press("Enter");
  const mail = settings.getByRole("checkbox", { name: "Seedlings · Email" });
  await mail.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(mail).toBeFocused();
  await button.click();
  await expect(mail).toHaveCount(0);
  await expect(button).toHaveAccessibleDescription("Inbox, Email, Browser");
});

test("supports pointer pauses in forced colors and updates to host disabled state", async ({
  page,
}) => {
  const settings = await setup(page);
  const control = settings.getByRole("switch", { name: "Seedlings · Active" });
  await control.click();
  await expect(control).not.toBeChecked();
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await control.click();
  await expect(control).toBeChecked();
  await settings.evaluate((node) => node.setAttribute("disabled", ""));
  await expect(control).toBeDisabled();
  await expect(
    settings.getByRole("checkbox", { name: "Seedlings · Email" })
  ).toBeDisabled();
});
