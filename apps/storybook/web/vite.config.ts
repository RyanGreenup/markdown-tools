import type { UserConfig } from "vite";

import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { defineConfig } from "vitest/config";

const config: UserConfig = defineConfig({
  resolve: { tsconfigPaths: true },
  // Turnkey client mode: no index.html and no mount file. The plugin generates
  // the entries around src/App.tsx (wrapped in src/Document.tsx) and `vite build`
  // prerenders the shell into a purely static dist/client.
  plugins: [
    // Generates src/routeTree.gen.ts from src/routes; must be registered
    // before solid().
    tanstackRouter({ target: "solid", autoCodeSplitting: true }),
    // Client mode only: TanStack's SSR needs per-request router wiring the
    // generated streaming entry does not perform (see the README's SSR note).
    solid({ start: true, diagnostics: true }),
    tailwindcss(),
  ],
  server: {
    port: 3000,
  },
  test: {
    environment: "jsdom",
    globals: false,
    setupFiles: ["./vitest-setup.ts"],
    // With few tests, sharing one module graph is faster.
    isolate: false,
  },
  build: {
    target: "esnext",
    assetsInlineLimit: 0,
  },
});

// Vite requires a default export for its config file
// oxlint-disable-next-line import/no-default-export
export default config;
