import { defineConfig } from "orval";

export default defineConfig({
  navigator: {
    input: {
      // The event stream never ends, so a request function cannot return it.
      filters: { mode: "exclude", tags: ["events"] },
      target: "../vite-navigator/openapi.json",
    },
    output: {
      clean: true,
      client: "fetch",
      mode: "single",
      override: {
        fetch: { includeHttpResponseReturnType: false },
        mutator: { name: "navigatorFetch", path: "src/fetcher.ts" },
      },
      target: "src/generated/navigator.ts",
    },
  },
});
