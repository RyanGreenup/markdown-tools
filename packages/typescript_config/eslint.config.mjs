import { defineConfig } from "@ryangreenup/eslint-config";

// No framework and nothing to type-check here; antfu's jsonc rules lint the
// shared tsconfig JSON files and package.json. oxfmt (shared oxfmt.json, also
// run by the pre-commit hook) formats this package, so the stylistic and
// formatter rules are off.
export default defineConfig({
  stylistic: false,
  formatters: false,
});
