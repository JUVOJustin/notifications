import { defineConfig } from "oxfmt";
import base from "ultracite/oxfmt";

import { generatedFiles } from "./quality-ignore.ts";

export default defineConfig({
  ...base,
  ignorePatterns: [...base.ignorePatterns, ...generatedFiles],
});
