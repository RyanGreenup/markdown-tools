import { base } from "@ryangreenup/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [base],
  // Orval writes this folder; `pnpm run generate` formats it.
  ignorePatterns: ["src/generated"],
});
