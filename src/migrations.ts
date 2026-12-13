import { migrationData } from "./migration-data.js";
import type { Database, Statement } from "./storage.js";

interface Applied {
  version: number;
  name: string;
  checksum: string;
}

const createLedger = `CREATE TABLE IF NOT EXISTS nt_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  checksum TEXT NOT NULL
)`;

const history = async (db: Database) => {
  const exists =
    db.dialect === "postgres"
      ? "SELECT 1 AS present WHERE to_regclass('nt_migrations') IS NOT NULL"
      : "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'nt_migrations'";

  const tables = await db.query(exists);

  if (!tables.length) {
    return [];
  }

  return db.query<Applied>(
    "SELECT version, name, checksum FROM nt_migrations ORDER BY version"
  );
};

/** Read-only. Reject incompatible, out-of-order or modified migration history. */
export const checkMigrations = async (db: Database) => {
  const bundle = migrationData[db.dialect];
  const applied = await history(db);

  for (const [index, row] of applied.entries()) {
    const expected = bundle[index];

    if (!expected || expected.version !== row.version) {
      throw new Error(
        `Unexpected notification migration version ${row.version} at position ${index + 1}.`
      );
    }

    if (expected.name !== row.name || expected.checksum !== row.checksum) {
      throw new Error(
        `Notification migration ${expected.name} differs from its applied version.`
      );
    }
  }

  return {
    current: applied.length,
    latest: bundle.length,
    pending: bundle.slice(applied.length).map(({ name }) => name),
  };
};

/** Apply all missing versions and record their checksums in one atomic batch. */
export const migrate = async (db: Database) => {
  const status = await checkMigrations(db);

  if (!status.pending.length) {
    return status;
  }

  const batch: Statement[] = [{ sql: createLedger }];

  for (const migration of migrationData[db.dialect].slice(status.current)) {
    batch.push({
      sql: "INSERT INTO nt_migrations (version,name,checksum) VALUES (?,?,?)",
      params: [migration.version, migration.name, migration.checksum],
    });

    for (const sql of migration.statements) {
      batch.push({ sql });
    }
  }

  try {
    await db.batch(batch);
  } catch (error) {
    // A competing deployment can win the version insert. Accept only the exact desired history.
    const observed = await checkMigrations(db);

    if (observed.pending.length) {
      throw error;
    }

    return observed;
  }

  return checkMigrations(db);
};
