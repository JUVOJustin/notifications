import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import landmines from "ultracite/oxlint/landmines";
import playwright from "ultracite/oxlint/playwright";
import vitest from "ultracite/oxlint/vitest";

import { generatedFiles } from "./quality-ignore.ts";

export default defineConfig({
  env: core.env,
  extends: [core, playwright, landmines, antiSlop],
  overrides: vitest.overrides.map((ruleSet) => ({
    ...ruleSet,
    files: ["test/**/*.test.ts"],
  })),
  jsPlugins: landmines.jsPlugins,
  ignorePatterns: [...core.ignorePatterns, ...generatedFiles],
  rules: { "landmines-style/no-comments": "off" },
});
