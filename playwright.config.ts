import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./browser-test",
  globalTimeout: 150_000,
  workers: 1,
  projects: [
    {
      name: "chromium",
      use: {
        browserName: "chromium",
        channel: "chromium",
        launchOptions: { args: ["--host-resolver-rules=MAP * ~NOTFOUND"] },
      },
    },
    { name: "firefox", use: { browserName: "firefox" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
});
