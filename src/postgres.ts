import type { Database, Row, SqlValue, Statement } from "./storage.js";

interface Connection {
  query: (sql: string, params?: SqlValue[]) => Promise<{ rows: Row[] }>;
}

interface Client extends Connection {
  release: (discard?: boolean) => void;
}

interface Pool extends Connection {
  connect: () => Promise<Client>;
}

// The library's SQL uses ? parameters. Leave quoted text and comments intact.
const tokens = /'(?:''|[^'])*'|"(?:""|[^"])*"|--[^\n]*|\/\*[\s\S]*?\*\/|\?/gu;

const execute = (connection: Connection, { sql, params = [] }: Statement) => {
  let index = 0;

  const text = sql.replaceAll(tokens, (token) => {
    if (token !== "?") {
      return token;
    }

    index += 1;

    return `$${index}`;
  });

  if (index !== params.length) {
    throw new Error("SQL parameter count mismatch.");
  }

  return connection.query(text, [...params]);
};

const transaction = async (
  client: Client,
  statements: readonly Statement[]
) => {
  let discard = false;

  try {
    await client.query("BEGIN");
    const results: Row[][] = [];

    for (const statement of statements) {
      // A single PostgreSQL transaction belongs to one client with ordered queries.
      // oxlint-disable-next-line no-await-in-loop
      const { rows } = await execute(client, statement);
      results.push(rows);
    }

    await client.query("COMMIT");

    return results;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discard = true;
    }

    throw error;
  } finally {
    client.release(discard);
  }
};

/** Adapt a caller-owned pg.Pool. Connections are held only for the lifetime of a batch. */
export const postgres = (pool: Pool) =>
  ({
    dialect: "postgres",
    async query<T = Row>(sql: string, params?: readonly SqlValue[]) {
      const { rows } = await execute(pool, { sql, params });

      // SAFETY: pg returns untyped rows. Our SQL controls the projection for T.
      return rows as T[];
    },
    async batch(statements) {
      if (!statements.length) {
        return [];
      }

      return transaction(await pool.connect(), statements);
    },
  }) satisfies Database;
