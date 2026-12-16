import { defineConfig } from "./src/index.js";

// oxfmt (shared oxfmt.json, also run by the pre-commit hook) formats this
// package, so the stylistic and formatter rules are off here.
export default defineConfig(
  {
    stylistic: false,
    formatters: false,
    ignores: ["src/generated/**"],
  },
  {
    // oxfmt's sortImports owns import order.
    rules: {
      "perfectionist/sort-imports": "off",
    },
  },
  {
    files: ["package.json"],
    rules: {
      // oxfmt owns package metadata ordering as well as whitespace.
      "jsonc/sort-keys": "off",
    },
  },
);
