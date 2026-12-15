import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { d1 } from "../src/d1.js";
import { checkMigrations, migrate } from "../src/migrations.js";
import { upgradeToDigests } from "./digest-upgrade.js";

describe("Cloudflare D1", () => {
  it("preserves v0.2 deliveries, members and choices while adding digests", async () => {
    const db = d1(env.DB);
    await upgradeToDigests(db);
    await expect(checkMigrations(db)).resolves.toMatchObject({
      current: 3,
      pending: [],
    });
  });

  it("installs the bundled migrations once and reads the ledger from the primary", async () => {
    const db = d1(env.DB);
    const status = await migrate(db);
    expect(status.current).toBeGreaterThan(0);
    expect(status.pending).toStrictEqual([]);
    await expect(migrate(db)).resolves.toStrictEqual(status);
    await expect(checkMigrations(db)).resolves.toStrictEqual(status);
  });

  it("binds parameters in D1 statements and rolls back a failed batch", async () => {
    const db = d1(env.DB);
    await db.query("CREATE TABLE seeds (id INTEGER PRIMARY KEY, label TEXT)");

    const insert = {
      sql: "INSERT INTO seeds (id, label) VALUES (?, ?) RETURNING label",
      params: [1, "Basil?"],
    };

    const select = { sql: "SELECT label FROM seeds WHERE id=?", params: [1] };
    await expect(db.batch([insert, insert])).rejects.toThrow("UNIQUE");
    await expect(db.query(select.sql, select.params)).resolves.toStrictEqual(
      []
    );
    await expect(db.batch([insert, select])).resolves.toStrictEqual([
      [{ label: "Basil?" }],
      [{ label: "Basil?" }],
    ]);
    await expect(db.batch([])).resolves.toStrictEqual([]);
  });
});
