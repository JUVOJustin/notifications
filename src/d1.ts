import type { Database, Row, SqlValue, Statement } from "./storage.js";

interface Prepared<S> {
  bind: (...values: SqlValue[]) => S;
  all: <T>() => Promise<{ results: T[] }>;
}

interface Session<S> {
  prepare: (sql: string) => S;
  batch: <T>(statements: S[]) => Promise<{ results: T[] }[]>;
}

interface Binding<S> {
  withSession: (constraint: "first-primary") => Session<S>;
}

const prepare = <S extends Prepared<S>>(
  session: Session<S>,
  { sql, params }: Statement
) => {
  const statement = session.prepare(sql);

  return params?.length ? statement.bind(...params) : statement;
};

/** Each operation starts on the primary, even on a replicated D1 database. */
export const d1 = <S extends Prepared<S>>(binding: Binding<S>) =>
  ({
    dialect: "d1",
    async query<T = Row>(sql: string, params?: readonly SqlValue[]) {
      const session = binding.withSession("first-primary");
      const result = await prepare(session, { sql, params }).all<T>();

      return result.results;
    },
    async batch(statements) {
      if (!statements.length) {
        return [];
      }

      const session = binding.withSession("first-primary");

      const results = await session.batch<Row>(
        statements.map((statement) => prepare(session, statement))
      );

      return results.map(({ results: rows }) => rows);
    },
  }) satisfies Database;
