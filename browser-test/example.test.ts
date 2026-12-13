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
  const channel = page.getByRole("checkbox", { name: "Jungpflanzen · E-Mail" });
  await expect(channel).not.toBeChecked();
  await channel.click();
  await expect(channel).toBeChecked();
  await page.getByRole("radio", { name: "Einzelabo" }).check();
  await expect(page.locator("notification-subscription")).toBeVisible();
  await expect(channel).toBeChecked();
  await page.getByRole("button", { name: "Zurücksetzen" }).click();
  await expect(channel).not.toBeChecked();
  await page.getByRole("radio", { name: "Liste" }).check();
  await expect(page.locator("notification-preferences")).toBeVisible();
  await page.getByRole("radio", { name: "Kompakt" }).check();
  await expect(
    page.getByRole("button", { name: "Jungpflanzen" })
  ).toBeVisible();
  expect(requests).toEqual([]);
});
