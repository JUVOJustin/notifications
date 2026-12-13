export type SqlValue = string | number | null;

export interface Statement {
  sql: string;
  params?: readonly SqlValue[];
}

export type Row = Record<string, SqlValue>;

export interface Database {
  readonly dialect: "sqlite" | "postgres" | "d1";
  query: <T = Row>(sql: string, params?: readonly SqlValue[]) => Promise<T[]>;
  batch: (statements: readonly Statement[]) => Promise<Row[][]>;
}
