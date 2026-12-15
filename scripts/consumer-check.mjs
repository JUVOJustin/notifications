import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import paths from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const manifest = JSON.parse(await readFile("package.json", "utf-8"));

const tarball = paths.resolve(
  "artifacts",
  `juvojustin-notifications-${manifest.version}.tgz`
);

const consumer = await mkdtemp(paths.join(tmpdir(), "notifications-consumer-"));

await writeFile(
  paths.join(consumer, "package.json"),
  JSON.stringify({ name: "consumer", private: true, type: "module" })
);

// npm, not the workspace pnpm, so the check matches a plain application install.
await run("npm", ["install", "--ignore-scripts", "--no-audit", tarball], {
  cwd: consumer,
  timeout: 120_000,
});

const smoke = `
import { createNotifications } from "@juvojustin/notifications";
import { createPreferenceStore } from "@juvojustin/notifications/preferences";
import { checkMigrations, migrate } from "@juvojustin/notifications/migrations";

const store = createPreferenceStore();
if (typeof createNotifications !== "function" || store.getSnapshot().status !== "idle") {
  throw new Error("Unexpected public API");
}
if (typeof migrate !== "function" || typeof checkMigrations !== "function") {
  throw new Error("Missing migrations");
}
`;

await writeFile(paths.join(consumer, "smoke.mjs"), smoke);

await run("node", ["smoke.mjs"], { cwd: consumer, timeout: 30_000 });

process.stdout.write(`Installed and imported ${tarball} in ${consumer}\n`);
