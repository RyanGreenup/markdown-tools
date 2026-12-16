import { solid, tanstackRouter, vite } from "@ryangreenup/oxlint-config";
import { defineConfig } from "oxlint";

/**
 * Additional ignored files
 *
 * ## Ignores
 *
 * ### Solid-ui
 *
 * Solid-ui components [Solid-ui] [^@1864424] components and the `cn` helper are vendored by
 * solid-ui-cli [^65c74c1], which in turn is a thin wrapper over [ui-sdk]. These
 * are not linted, but anything extending them is, so this should remain narrow,
 * keep `ui/` for Solid-UI components and extend them elsewhere. The CLI also
 * vendors `src/hooks/use-mobile.ts` as a dependency of the sidebar component.
 *
 * [^@a4fba8a]
 * [^@a4fba8a]: UI SDK. (n.d.). UI SDK. Retrieved December 10, 2026, from https://ui-sdk.dev/
 *
 * [ui-sdk]: https://ui-sdk.dev/
 *
 * [^@1864424]: Vite. (n.d.). Solid UI. Retrieved December 10, 2026, from https://www.solid-ui.com/docs/installation/vite/
 *
 * [Solid-ui]: https://www.solid-ui.com/docs/installation/vite/
 */
const additionalIgnorePatterns = [
  "src/components/ui/**",
  "src/hooks/use-mobile.ts",
  "src/lib/utils.ts",
];

export default defineConfig({
  extends: [solid, vite, tanstackRouter],
  ignorePatterns: ["src/routeTree.gen.ts", ...additionalIgnorePatterns],
  overrides: [
    {
      // @solidjs/vite-plugin finds the app and the document shell by these
      // names and reads their default export; App also loads global styles
      files: ["src/App.tsx", "src/Document.tsx"],
      rules: {
        "import/no-default-export": "off",
        "import/no-unassigned-import": "off",
        "unicorn/filename-case": "off",
      },
    },
    {
      // Registers jest-dom matchers for their side effect
      files: ["vitest-setup.ts"],
      rules: {
        "import/no-unassigned-import": "off",
      },
    },
    {
      // Electron entry points run their setup at module top level, which is
      // not test code
      files: ["electron/**"],
      rules: {
        "vitest/require-hook": "off",
      },
    },
    {
      // The main process is a Node program: it logs to the terminal and reads
      // ELECTRON_RENDERER_URL, which `electron-vite dev` sets. Electron event
      // handlers return void, so async work is started with `void task();`
      // (each task handles its own errors), as no-floating-promises expects.
      files: ["electron/main/**"],
      rules: {
        "eslint/no-console": "off",
        "eslint/no-void": ["error", { allowAsStatement: true }],
        "node/no-process-env": "off",
      },
    },
  ],
});
