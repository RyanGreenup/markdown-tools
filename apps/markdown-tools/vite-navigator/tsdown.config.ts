import { defineConfig } from "tsdown";

export default defineConfig({
  dts: {
    generator: "tsgo",
  },
  entry: ["src/index.ts", "src/astro.ts"],
  exports: true,
});
