import starlight from "@astrojs/starlight";
import { astroNavigator } from "@ryangreenup/vite-navigator/astro";
import { defineConfig } from "astro/config";

export default defineConfig({
  integrations: [
    astroNavigator(),
    starlight({
      sidebar: [
        { items: [{ autogenerate: { directory: "guides" } }], label: "Guides" },
        {
          items: [{ autogenerate: { directory: "reference" } }],
          label: "Reference",
        },
      ],
      title: "Vite Navigator",
    }),
  ],
});
