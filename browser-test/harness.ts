import type {
  PreferenceChange,
  PreferenceMatrix,
} from "@juvojustin/notifications/preferences";
import type { Page } from "@playwright/test";
import { build } from "esbuild";

import { garden } from "./garden.js";

declare const notifications: typeof import("../examples/profile/elements.js");

const origin = "https://garden.invalid/";

const markup = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="color-scheme" content="light dark">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Garden preferences</title>
  <style>
    :root { color-scheme: light dark; font-family: system-ui, sans-serif; background: light-dark(#fcfefd, #152320); }
    body { margin: 0; padding: 1.25rem; }
    main { max-inline-size: 55rem; margin-inline: auto; }
    h1 { font-size: 1.5rem; font-weight: 650; letter-spacing: -.025em; margin: 0; }
  </style>
</head>
<body>
  <main>
    <h1>Notifications</h1>
    <notification-preferences></notification-preferences>
  </main>
</body>
</html>`;

const loadUI = async () => {
  const bundle = await build({
    entryPoints: ["examples/profile/elements.ts"],
    platform: "browser",
    bundle: true,
    write: false,
    globalName: "notifications",
  });

  const [file] = bundle.outputFiles;

  if (!file) {
    throw new Error("Missing preferences bundle");
  }

  return file.text;
};

export const setup = async (page: Page, initial: PreferenceMatrix = garden) => {
  await page.context().route("**/*", async (route) => {
    await (route.request().url() === origin
      ? route.fulfill({ contentType: "text/html", body: markup })
      : route.abort());
  });
  await page.goto(origin);
  await page.addScriptTag({ content: await loadUI() });
  await page.evaluate((snapshot) => {
    const settings = document.querySelector("notification-preferences");

    if (!settings) {
      throw new Error("Missing preferences");
    }

    // Exercise properties set before custom element upgrade and repeated registration.
    settings.matrix = snapshot;
    settings.save = (patch: PreferenceChange) => {
      const current = structuredClone(settings.matrix);

      const row = current?.subscriptions.find(
        ({ id }) => id === patch.subscription
      );

      const target = patch.channel
        ? row?.channels.find(({ id }) => id === patch.channel)
        : row;

      if (!(current && target) || target.required) {
        throw new Error("Unknown or required setting");
      }

      target.enabled = patch.enabled;

      return Promise.resolve(current);
    };

    settings.addEventListener("notification-change", (event) => {
      if (event instanceof CustomEvent) {
        settings.dataset.last = JSON.stringify(event.detail);
      }
    });

    document.addEventListener("notification-digest-change", (event) => {
      if (event instanceof CustomEvent) {
        settings.dataset.lastDigest = JSON.stringify(event.detail);
      }
    });
    notifications.registerNotificationElements();
    notifications.registerNotificationElements();
  }, initial);

  return page.locator("notification-preferences");
};
