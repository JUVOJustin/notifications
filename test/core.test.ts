import { DatabaseSync } from "node:sqlite";

import { afterAll, describe } from "vitest";

import { sqlite } from "../src/sqlite.js";
import { behavior } from "./behavior.js";

describe("Local database", () => {
  const connection = new DatabaseSync(":memory:");
  const db = sqlite(connection);

  afterAll(() => connection.close());

  behavior("SQLite", () => db);
});
