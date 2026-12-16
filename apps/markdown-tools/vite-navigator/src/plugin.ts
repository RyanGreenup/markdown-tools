import type { Plugin } from "vite";

import { DEFAULT_EXTENSIONS } from "filesystem-routing/vite";
import path from "node:path";
import { normalizePath } from "vite";

import type { Server } from "./api.js";

import { createApi } from "./api.js";

/** Where a listening server is, as seen from the same machine. */
interface NavigatorUrls {
  /** URL of the route API: `pageUrl` and `__routes`. */
  apiUrl: string;
  /** URL of the app: the origin of the server and its `base`. */
  pageUrl: string;
}

interface ViteNavigatorOptions {
  /** App module that receives the page listener, relative to the Vite root. Defaults to `src/App.tsx`. */
  app?: string;
  /** Extensions of the route files, without a dot. Defaults to `js`, `jsx`, `ts`, `tsx`, and `tsrx`. */
  extensions?: readonly string[];
  /**
   * Called when the server listens, which is when its port is known. Defaults
   * to `tellParent`.
   */
  onListening?: (urls: Readonly<NavigatorUrls>) => void;
  /** Route directory, relative to the Vite root. Defaults to `src/routes`. */
  routesDir?: string;
}

/** A route API, and the way to tell it where its server listens. */
interface Navigator {
  /**
   * Report the origin of the server, such as `http://localhost:5173`.
   *
   * The plugin calls this itself for a server that Vite owns. Call it for a
   * server in middleware mode, whose HTTP server the plugin cannot see.
   */
  listening: (origin: string) => void;
  /** The Vite plugin that serves the route API. */
  plugin: Plugin;
}

/**
 * Write the script that obeys the events that the server pushes.
 *
 * @param eventsUrl - A JavaScript expression for the URL of the event stream.
 * @returns The script, which is safe to run more than once in a page.
 */
const pageListener = (eventsUrl: string): string => `
if (typeof window !== "undefined" && !window.__viteNavigator) {
  const events = (window.__viteNavigator = new EventSource(${eventsUrl}));
  events.addEventListener("navigate", (e) => location.assign(JSON.parse(e.data).href));
  events.addEventListener("reload", () => location.reload());
}
`;

/** Appended to the app module. */
const CLIENT = pageListener('import.meta.env.BASE_URL + "__routes/events"');

/**
 * Send the URLs to the process that spawned this one with an IPC channel.
 *
 * `vite-navigator serve` starts Vite that way, so it learns a port that the
 * system chose (`--port 0`) without any config in the app. Vite then stops
 * when that process goes away, so that a killed parent leaves no server.
 * Without an IPC channel, this does nothing.
 *
 * @param urls - Where the server is.
 */
const tellParent = (urls: Readonly<NavigatorUrls>): void => {
  process.send?.(urls);
  process.once("disconnect", () => {
    // oxlint-disable-next-line unicorn/no-process-exit, node/no-process-exit -- the parent that owns this server is gone, and nothing else can stop it
    process.exit();
  });
};

/**
 * Build the Vite plugin, with a way to report where its server listens.
 *
 * @param options - Where the routes and the app module are.
 * @returns The plugin and its `listening` function.
 */
const createNavigator = (
  options: Readonly<ViteNavigatorOptions> = {},
): Navigator => {
  const {
    app = "src/App.tsx",
    extensions = DEFAULT_EXTENSIONS,
    onListening = tellParent,
    routesDir = "src/routes",
  } = options;
  /** Reports the origin of the server that was configured last. */
  const latest: { listening?: (origin: string) => void } = {};

  const serve = async (vite: Server, https: boolean): Promise<void> => {
    const { base, root } = vite.config;
    // Each server has its own origin: one plugin can serve dev and preview.
    const server = { origin: "" };
    const listening = (origin: string): void => {
      server.origin = origin;
      const pageUrl = origin + base;
      onListening({ apiUrl: `${pageUrl}__routes`, pageUrl });
    };
    latest.listening = listening;
    const api = await createApi({
      location: { base, extensions, root, routesDir },
      origin: () => server.origin,
    });
    // Plugin middlewares run before Vite strips `base`, so mount below it.
    // Connect strips the mount path, so Fastify routes the rest of the URL.
    vite.middlewares.use(`${base}__routes`, (request, response) => {
      api.routing(request, response);
    });
    // The port is only known once the server listens, after this hook.
    vite.httpServer?.once("listening", () => {
      const address = vite.httpServer?.address();
      if (typeof address === "object" && address !== null) {
        const scheme = https ? "https" : "http";
        listening(`${scheme}://localhost:${String(address.port)}`);
      }
    });
  };

  const plugin: Plugin = {
    configurePreviewServer: async (vite) => {
      await serve(vite, vite.config.preview.https !== undefined);
    },
    configureServer: async (vite) => {
      await serve(vite, vite.config.server.https !== undefined);
    },
    name: "vite-navigator",
    transform(code, id) {
      const { root } = this.environment.config;

      return id === normalizePath(path.resolve(root, app))
        ? // oxlint-disable-next-line unicorn/no-null -- a `null` map tells Vite that the mappings are unchanged
          { code: code + CLIENT, map: null }
        : undefined;
    },
  };

  return {
    listening: (origin) => {
      latest.listening?.(origin);
    },
    plugin,
  };
};

/**
 * Serve a route API from `vite` (dev) and `vite preview` (build).
 *
 * The endpoints are under `<base>__routes`:
 *
 * - `GET  /` returns `{ routes: [{ file, path, params }] }`.
 * - `GET  /events` is the event stream that the page listener reads.
 * - `POST /navigate?file=|route=` sends every open page to the route and
 *   returns `{ path, href, clients }`.
 * - `POST /reload` fully reloads every open page and returns `{ clients }`.
 * - `GET  /html?file=|route=` returns the HTML that the server sends for the page.
 * - `GET  /openapi.json` returns the OpenAPI document of these endpoints.
 *
 * `file` is relative to the Vite root, and `route` is a pattern from the
 * listing. Query params with the same names fill the dynamic segments:
 * `?file=src/routes/users/[id].tsx&id=1`. A route param therefore cannot be
 * named `file` or `route`.
 *
 * An error is `{ error: { code, message, ...details } }` with a 4xx or 5xx status.
 *
 * @param options - Where the routes and the app module are.
 * @returns The Vite plugin.
 */
const viteNavigator = (options: Readonly<ViteNavigatorOptions> = {}): Plugin =>
  createNavigator(options).plugin;

export { createNavigator, pageListener, viteNavigator };
export type { Navigator, NavigatorUrls, ViteNavigatorOptions };
