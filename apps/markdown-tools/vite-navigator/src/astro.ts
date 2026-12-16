import type { Plugin } from "vite";

import type { ViteNavigatorOptions } from "./plugin.js";

import { createNavigator, pageListener } from "./plugin.js";

/** The part of the Astro config that this integration reads. */
interface AstroConfig {
  /** The base path of the site, with or without a slash at its end. */
  base: string;
}

/** What Astro passes to `astro:config:setup`, as far as this integration uses it. */
interface ConfigSetup {
  command: string;
  config: Readonly<AstroConfig>;
  injectScript: (stage: "page", content: string) => void;
  updateConfig: (config: { vite: { plugins: Plugin[] } }) => unknown;
}

/** What Astro passes to `astro:server:start`. */
interface ServerStart {
  address: { port: number };
}

/** An Astro integration. Astro is not a dependency, so this names its shape. */
interface AstroNavigatorIntegration {
  hooks: {
    "astro:config:setup": (setup: Readonly<ConfigSetup>) => void;
    "astro:server:start": (start: Readonly<ServerStart>) => void;
  };
  name: string;
}

type AstroNavigatorOptions = Omit<ViteNavigatorOptions, "app">;

/**
 * Serve the route API from `astro dev`.
 *
 * Astro runs Vite in middleware mode and has no app module, so this does what
 * the Vite plugin cannot do there: it adds the page listener to every page,
 * and it reports the port when Astro listens.
 *
 * The defaults fit Starlight: the routes are the `md` and `mdx` files of
 * `src/content/docs`. For the pages of Astro itself, pass
 * `{ routesDir: "src/pages", extensions: ["astro", "md", "mdx"] }`.
 *
 * @param options - Where the routes are.
 * @returns The Astro integration.
 */
const astroNavigator = (
  options: Readonly<AstroNavigatorOptions> = {},
): AstroNavigatorIntegration => {
  const navigator = createNavigator({
    extensions: ["md", "mdx"],
    routesDir: "src/content/docs",
    ...options,
  });

  return {
    hooks: {
      "astro:config:setup": (setup) => {
        if (setup.command !== "dev") {
          return;
        }
        const base = setup.config.base.replace(/\/?$/u, "/");
        setup.updateConfig({ vite: { plugins: [navigator.plugin] } });
        setup.injectScript(
          "page",
          pageListener(JSON.stringify(`${base}__routes/events`)),
        );
      },
      "astro:server:start": (start) => {
        navigator.listening(`http://localhost:${String(start.address.port)}`);
      },
    },
    name: "vite-navigator",
  };
};

export { astroNavigator };
export type { AstroNavigatorIntegration, AstroNavigatorOptions };
