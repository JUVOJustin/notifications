import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { checkMigrations, migrate } from "../src/migrations.js";
import { sqlite } from "../src/sqlite.js";
import type { Database } from "../src/storage.js";

describe("SQLite", () => {
  let connection: DatabaseSync;
  let db: Database;

  beforeEach(() => {
    connection = new DatabaseSync(":memory:");
    db = sqlite(connection);
  });

  afterEach(() => {
    connection.close();
  });

  it("reports all pending versions without writing and handles a racing installer", async () => {
    const initial = await checkMigrations(db);
    expect(initial.current).toBe(0);
    expect(initial.pending[0]).toBe("0001_core.sql");
    await expect(
      db.query("SELECT name FROM sqlite_master WHERE type = 'table'")
    ).resolves.toStrictEqual([]);

    const [first, second] = await Promise.all([migrate(db), migrate(db)]);
    expect(first).toStrictEqual({
      current: initial.latest,
      latest: initial.latest,
      pending: [],
    });
    await expect(migrate(db)).resolves.toStrictEqual(second);
  });

  it("refuses checksums that differ from the installed bundle", async () => {
    await migrate(db);
    await db.query("UPDATE nt_migrations SET checksum = ? WHERE version = ?", [
      "changed",
      1,
    ]);
    await expect(checkMigrations(db)).rejects.toThrow("differs");
    await expect(migrate(db)).rejects.toThrow("differs");
  });

  it("detects an unexpected version before writing anything", async () => {
    const { latest } = await migrate(db);
    await db.query("UPDATE nt_migrations SET version = ? WHERE version = ?", [
      latest + 1,
      1,
    ]);
    await expect(migrate(db)).rejects.toThrow(
      "Unexpected notification migration version"
    );
    await expect(
      db.query("SELECT version FROM nt_migrations WHERE version=1")
    ).resolves.toStrictEqual([]);
  });

  it("returns ordered rows with bound parameters and preserves the caller's connection on failure", async () => {
    const query =
      "INSERT INTO leaves (id, label) VALUES (?, ?) RETURNING label";

    const insert = { sql: query, params: [1, "Mint?"] };
    const select = { sql: "SELECT label FROM leaves WHERE id=?", params: [1] };
    await db.query("CREATE TABLE leaves (id INTEGER PRIMARY KEY, label TEXT)");
    await expect(db.batch([insert, insert])).rejects.toThrow("UNIQUE");
    expect(connection.isTransaction).toBeFalsy();
    await expect(db.query(select.sql, select.params)).resolves.toStrictEqual(
      []
    );
    await expect(db.batch([insert, select])).resolves.toStrictEqual([
      [{ label: "Mint?" }],
      [{ label: "Mint?" }],
    ]);
    await expect(db.batch([])).resolves.toStrictEqual([]);
  });
});
