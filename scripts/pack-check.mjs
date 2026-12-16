import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import paths from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const output = paths.resolve("artifacts");
const manifest = JSON.parse(await readFile("package.json", "utf-8"));

const filename = paths.resolve(
  output,
  `juvojustin-notifications-${manifest.version}.tgz`
);

const allowed =
  /^package\/(?:LICENSE|README\.md|package\.json|docs\/[a-z-]+\.md|dist\/[a-z0-9-]+\.(?:js|d\.ts)|migrations\/(?:sqlite|postgres|d1)\/\d{4}_[a-z_]+\.sql)$/u;

await mkdir(output, { recursive: true });

await run("pnpm", ["pack", "--pack-destination", output], { timeout: 60_000 });

const { stdout: listing } = await run("tar", ["-tzf", filename]);
const files = new Set(listing.trim().split("\n"));

for (const path of files) {
  assert.match(path, allowed);
  assert.doesNotMatch(
    path,
    /^package\/dist\/(?:elements|preference-style|preference-view|profile)\./u
  );
}

for (const file of [
  "package/package.json",
  "package/LICENSE",
  "package/README.md",
  "package/docs/digests.md",
  "package/docs/preferences.md",
  "package/docs/inbox.md",
  "package/dist/digests.js",
]) {
  assert.ok(files.has(file), `Missing ${file}`);
}

const { stdout: json } = await run("tar", [
  "-xOzf",
  filename,
  "package/package.json",
]);

const packed = JSON.parse(json);

assert.equal(packed.name, "@juvojustin/notifications");

assert.equal(packed.version, manifest.version);

assert.equal(packed.publishConfig.access, "public");

assert.ok(packed.dependencies.chat);

assert.ok(packed.exports["./preferences"]);

assert.equal(packed.exports["./elements"], undefined);

assert.equal(packed.exports["./profile"], undefined);

assert.equal(packed.scripts, undefined);

assert.equal(packed.devDependencies, undefined);

assert.doesNotMatch(json, /workspace:|file:|link:/u);

for (const value of Object.values(packed.exports)) {
  for (const path of [value.import, value.types]) {
    assert.ok(files.has(`package/${path.slice(2)}`), `Missing export ${path}`);
  }
}

for (const dialect of ["sqlite", "d1", "postgres"]) {
  assert.ok(files.has(`package/migrations/${dialect}/0001_core.sql`));
  assert.ok(files.has(`package/migrations/${dialect}/0002_subscriptions.sql`));
  assert.ok(files.has(`package/migrations/${dialect}/0003_digests.sql`));
  assert.ok(files.has(`package/migrations/${dialect}/0004_inbox_states.sql`));
}

await run(
  "pnpm",
  ["publish", filename, "--dry-run", "--access", "public", "--no-git-checks"],
  { timeout: 60_000 }
);

process.stdout.write(`Verified ${filename}\n`);
