import { defineConfig } from "vitest/config";

// Every case runs twice, once reading its document as Markdown and once as
// MDX. The two are meant to behave the same, and the only way to keep that
// true is to hold every case to it rather than a chosen few.
export default defineConfig({
  test: {
    projects: [
      { test: { name: "markdown", include: ["server/**/*.test.ts"] } },
      {
        test: {
          name: "mdx",
          include: ["server/**/*.test.ts"],
          setupFiles: ["./server/parse/as-mdx.setup.ts"],
        },
      },
    ],
  },
});
