import { defineConfig } from "tsdown";

export default defineConfig({
  dts: {
    generator: "tsgo",
  },
  // One entry per runtime, this ensures each side only loads what it can run: the
  // script and Vite entries load in Node, the Electron entries in the main
  // process and the preload, and the rest in the page.
  entry: {
    index: "./src/index.ts",
    script: "./src/script.ts",
    solid: "./src/solid.ts",
    vite: "./src/vite.ts",
    "electron/main": "./src/electron/main.ts",
    "electron/preload": "./src/electron/preload.ts",
  },
  exports: true,
});
