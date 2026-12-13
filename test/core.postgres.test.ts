import { Pool } from "pg";
import { beforeAll, afterAll, describe } from "vitest";

import { postgres } from "../src/postgres.js";
import { behavior } from "./behavior.js";

describe("Database server", () => {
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
    max: 5,
  });

  const db = postgres(pool);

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

  behavior("PostgreSQL", () => db);
});
