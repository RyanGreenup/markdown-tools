import type { UserConfig } from "electron-vite";

import { colorSchemeScriptPlugin } from "@ryangreenup/color-scheme/vite";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { defineConfig } from "electron-vite";
import { resolve } from "node:path";

/**
 * Desktop build config
 *
 * `electron-vite build` writes the main process, preload and renderer to `out/`.
 * The renderer does not inherit `vite.config.ts`, so the web  plugins and the `~/`
 * alias are repeated here.
 */
/**
 * Dependencies to bundle into the main process and the preload
 *
 * electron-vite leaves `dependencies` as runtime imports there, but the
 * packaged app ships no `node_modules` (see electron-builder.yml).
 */
const bundledDeps = [
  // Workspace packages the main and preload bundles import
  "@ryangreenup/color-scheme",
  "@ryangreenup/electron-config",
];

const config: UserConfig = defineConfig({
  main: {
    build: {
      lib: { entry: resolve("electron/main/index.ts") },
      externalizeDeps: { exclude: bundledDeps },
    },
  },
  preload: {
    build: {
      lib: { entry: resolve("electron/preload/index.ts") },
      externalizeDeps: { exclude: bundledDeps },
    },
  },
  renderer: {
    root: resolve("electron/renderer"),
    publicDir: resolve("public"),
    resolve: { tsconfigPaths: true },
    plugins: [
      // Must run before solid(). The renderer root is electron/renderer, so
      // the route paths are absolute.
      tanstackRouter({
        target: "solid",
        autoCodeSplitting: true,
        routesDirectory: resolve("src/routes"),
        generatedRouteTree: resolve("src/routeTree.gen.ts"),
      }),
      // Plain client build: electron/renderer/main.tsx is the entry, so no
      // start mode.
      solid(),
      tailwindcss(),
      // Adds the color scheme script to `<head>` and allows it by hash in the
      // page's CSP. The web build adds it in src/Document.tsx instead.
      colorSchemeScriptPlugin(),
    ],
    build: {
      target: "esnext",
      assetsInlineLimit: 0,
      rolldownOptions: { input: resolve("electron/renderer/index.html") },
    },
  },
});

// electron-vite requires a default export for its config file
// oxlint-disable-next-line import/no-default-export
export default config;
