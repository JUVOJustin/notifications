import type { DatabaseSync } from "node:sqlite";

import type { Database, Row, SqlValue } from "./storage.js";

const run = <T>(operation: () => T) => {
  try {
    return Promise.resolve(operation());
  } catch (error) {
    return Promise.reject(error);
  }
};

/** Adapt a caller-owned node:sqlite connection. A batch never yields mid-transaction. */
export const sqlite = (connection: DatabaseSync) => {
  const execute = <T>(sql: string, params: readonly SqlValue[] = []) =>
    // SAFETY: node:sqlite returns untyped rows. Our SQL controls the projection for T.
    connection
      .prepare(sql)
      .all(...params)
      .map((row) => ({ ...row })) as T[];

  return {
    dialect: "sqlite",
    query<T = Row>(sql: string, params?: readonly SqlValue[]) {
      return run(() => execute<T>(sql, params));
    },
    batch: (statements) =>
      run(() => {
        if (!statements.length) {
          return [];
        }

        connection.exec("BEGIN IMMEDIATE");

        try {
          const results = statements.map(({ sql, params }) =>
            execute<Row>(sql, params)
          );

          connection.exec("COMMIT");

          return results;
        } catch (error) {
          if (connection.isTransaction) {
            connection.exec("ROLLBACK");
          }

          throw error;
        }
      }),
  } satisfies Database;
};
