import { base } from "@ryangreenup/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [base],
  overrides: [
    {
      // Main-process code logs to the terminal. Electron event handlers
      // return void, so async work is started with `void task();` (each task
      // handles its own errors), as no-floating-promises expects.
      files: ["src/**"],
      rules: {
        "eslint/no-console": "off",
        "eslint/no-void": ["error", { allowAsStatement: true }],
      },
    },
  ],
});
