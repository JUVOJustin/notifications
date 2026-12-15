import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { migrationData } from "../src/migration-data.js";
import { checkMigrations, migrate } from "../src/migrations.js";
import { sqlite } from "../src/sqlite.js";
import type { Database } from "../src/storage.js";
import { upgradeToDigests } from "./digest-upgrade.js";
import { garden } from "./garden.js";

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

  it("preserves v0.2 deliveries, members and choices while adding digests", async () => {
    await upgradeToDigests(db);
    await expect(checkMigrations(db)).resolves.toMatchObject({
      current: 4,
      pending: [],
    });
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

  it("upgrades the released 0.1 schema and retains read and opt-out state", async () => {
    const checksum =
      "caa31570dac6748c0e038aac11023fe2ca54a94847340f6c686d772694e74f05";

    for (const bundle of Object.values(migrationData)) {
      expect(bundle[0]).toMatchObject({
        version: 1,
        name: "0001_core.sql",
        checksum,
      });
    }

    const [core] = migrationData.sqlite;
    expect.assert(core);
    await db.batch([
      {
        sql: "CREATE TABLE nt_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL)",
      },
      {
        sql: "INSERT INTO nt_migrations VALUES (1, '0001_core.sql', ?)",
        params: [checksum],
      },
      ...core.statements.map((sql) => ({ sql })),
      {
        sql: "INSERT INTO nt_preferences VALUES ('garden','fern','sprout','mail',0)",
      },
      {
        sql: "INSERT INTO nt_events VALUES ('garden','new-plant','sprout','fixture','{}',12)",
      },
      {
        sql: "INSERT INTO nt_items (tenant,id,event_id,audience,owner_id,locale,content,created_at,read_at) VALUES ('garden','mint','new-plant','user','fern','en',?,12,19)",
        params: [JSON.stringify({ title: "Mint" })],
      },
    ]);
    const before = await checkMigrations(db);
    expect(before.current).toBe(1);
    expect(before.pending[0]).toBe("0002_subscriptions.sql");

    const { service } = await garden(db, {
      catalog: {
        channels: [
          { id: "inbox", label: "Inbox" },
          { id: "mail", label: "Email" },
        ],
        subscriptions: [{ id: "plants", types: ["sprout"], label: "Plants" }],
      },
    });

    try {
      const api = service.forTenant("garden");
      const inbox = api.inbox("fern");
      await expect(inbox.unreadCount()).resolves.toBe(0);
      await expect(inbox.list()).resolves.toMatchObject({
        items: [{ id: "mint", readAt: 19, content: { title: "Mint" } }],
      });
      await expect(
        api.subscriptions().subscribers({
          type: "sprout",
          channel: "mail",
          users: [{ id: "fern" }],
        })
      ).resolves.toStrictEqual([]);
      await expect(migrate(db)).resolves.toMatchObject({ pending: [] });
    } finally {
      await service.close();
    }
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
