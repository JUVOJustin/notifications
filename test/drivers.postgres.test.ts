import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { checkMigrations, migrate } from "../src/migrations.js";
import { postgres } from "../src/postgres.js";
import { upgradeToDigests } from "./digest-upgrade.js";

const connectionString = process.env.NOTIFY_TEST_POSTGRES;

if (!connectionString) {
  throw new Error(
    "Set NOTIFY_TEST_POSTGRES to a disposable PostgreSQL test database."
  );
}

const schema = `test_${crypto.randomUUID().replaceAll("-", "")}`;

const pool = new Pool({
  connectionString,
  options: `-c search_path=${schema}`,
  max: 2,
});

const db = postgres(pool);

describe("PostgreSQL", () => {
  beforeAll(async () => {
    await pool.query(`CREATE SCHEMA ${schema}`);
  });

  afterAll(async () => {
    try {
      await pool.query(`DROP SCHEMA ${schema} CASCADE`);
    } finally {
      await pool.end();
    }
  });

  it("runs migrations in a dedicated schema and survives competing installers", async () => {
    const initial = await checkMigrations(db);
    expect(initial.current).toBe(0);
    const [first, second] = await Promise.all([migrate(db), migrate(db)]);
    expect(first.pending).toStrictEqual([]);
    expect(first.current).toBeGreaterThan(0);
    expect(second).toStrictEqual(first);
    await expect(migrate(db)).resolves.toStrictEqual(first);
  });

  it("preserves v0.2 deliveries, members and choices while adding digests", async () => {
    const previous = `${schema}_upgrade`;

    const upgrade = new Pool({
      connectionString,
      options: `-c search_path=${previous}`,
    });

    await pool.query(`CREATE SCHEMA ${previous}`);

    try {
      const database = postgres(upgrade);
      await upgradeToDigests(database);
      await expect(checkMigrations(database)).resolves.toMatchObject({
        current: 4,
        pending: [],
      });
    } finally {
      await upgrade.end();
      await pool.query(`DROP SCHEMA ${previous} CASCADE`);
    }
  });

  it("preserves question marks inside quoted literals and SQL comments", async () => {
    const rows = await db.query(
      "SELECT '?' AS marker, ?::text AS label, ?::int AS id /* ? */",
      ["Parsley?", 1]
    );

    expect(rows).toStrictEqual([{ marker: "?", label: "Parsley?", id: 1 }]);
    await expect(db.query("SELECT ?::text")).rejects.toThrow("parameter count");
  });

  it("rolls a failed batch back without releasing a busy client", async () => {
    await db.query("CREATE TABLE roots (id INTEGER PRIMARY KEY, label TEXT)");

    const insert = {
      sql: "INSERT INTO roots (id,label) VALUES (?,?) RETURNING label",
      params: [1, "Radish?"],
    };

    const select = { sql: "SELECT label FROM roots WHERE id=?", params: [1] };
    await expect(db.batch([insert, insert])).rejects.toThrow("duplicate key");
    await expect(db.query(select.sql, select.params)).resolves.toStrictEqual(
      []
    );
    await expect(db.batch([insert, select])).resolves.toStrictEqual([
      [{ label: "Radish?" }],
      [{ label: "Radish?" }],
    ]);
    await expect(db.batch([])).resolves.toStrictEqual([]);
    expect(pool.idleCount).toBe(pool.totalCount);
  });
});
