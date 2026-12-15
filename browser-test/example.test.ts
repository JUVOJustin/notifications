import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

test("the self-contained German example shares preferences across views and resets offline", async ({
  page,
}) => {
  const html = await readFile("artifacts/profile.html", "utf-8");
  const requests: string[] = [];
  await page.context().route("**/*", (route) => {
    requests.push(route.request().url());

    return route.abort();
  });
  await page.setContent(html);
  const frequency = page.getByRole("combobox", { name: "E-Mail" });
  await expect(frequency).toHaveValue("15");
  await frequency.selectOption({ label: "Stündlich" });
  await expect(frequency).toHaveValue("60");
  const channel = page.getByRole("checkbox", { name: "Jungpflanzen · E-Mail" });
  await expect(channel).not.toBeChecked();
  await channel.click();
  await expect(channel).toBeChecked();
  await expect(frequency).toHaveValue("60");
  await page.getByRole("radio", { name: "Einzelabo" }).check();
  await expect(page.locator("notification-subscription")).toBeVisible();
  await expect(page.getByRole("combobox")).toHaveCount(0);
  await expect(channel).toBeChecked();
  await page.getByRole("button", { name: "Zurücksetzen" }).click();
  await expect(channel).not.toBeChecked();
  await page.getByRole("radio", { name: "Liste" }).check();
  await expect(page.locator("notification-preferences")).toBeVisible();
  await expect(frequency).toHaveValue("15");
  await page.getByRole("radio", { name: "Kompakt" }).check();
  await frequency.selectOption({ label: "Ohne Zusammenfassung" });
  await expect(frequency).toHaveValue("0");
  await expect(
    page.getByRole("button", { name: "Jungpflanzen" })
  ).toBeVisible();
  expect(requests).toEqual([]);
});
