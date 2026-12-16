import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    exclude: ["test/**/*.worker.test.ts", "test/**/*.postgres.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // The D1 and PostgreSQL drivers run in test:worker and test:postgres.
      exclude: ["src/d1.ts", "src/postgres.ts", "src/migration-data.ts"],
      reporter: ["text-summary"],
      thresholds: { statements: 95, branches: 90, functions: 95, lines: 95 },
    },
  },
});
