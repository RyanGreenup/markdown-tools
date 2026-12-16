import { cliCfg } from "@ryangreenup/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [cliCfg],
  // Fixtures are inputs to the renderer, not code of this package.
  ignorePatterns: ["tests/fixtures/**"],
  overrides: [
    {
      // The e2e test blocks, synchronously is easier to read
      files: ["tests/**"],
      rules: {
        "node/no-sync": "off",
      },
    },
  ],
});
