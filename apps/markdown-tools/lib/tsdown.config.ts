import { defineConfig } from "tsdown";

export default defineConfig({
  dts: {
    generator: "tsgo",
  },
  // The provider module is resolved by path at render time, so it must be
  // emitted as its own file.
  entry: ["src/index.ts", "src/mdx-components.tsx"],
  exports: true,
});
