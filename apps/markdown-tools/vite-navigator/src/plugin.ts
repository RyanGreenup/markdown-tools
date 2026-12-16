import type { Plugin } from "vite";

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
  /**
   * Called when the server listens, which is when its port is known. Defaults
   * to `tellParent`.
   */
  onListening?: (urls: Readonly<NavigatorUrls>) => void;
  /** Route directory, relative to the Vite root. Defaults to `src/routes`. */
  routesDir?: string;
}

/** Appended to the app module: obeys the events that the server pushes. */
const CLIENT = `
if (!import.meta.env.SSR && !window.__viteNavigator) {
  const events = (window.__viteNavigator = new EventSource(import.meta.env.BASE_URL + "__routes/events"));
  events.addEventListener("navigate", (e) => location.assign(JSON.parse(e.data).href));
  events.addEventListener("reload", () => location.reload());
}
`;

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
const viteNavigator = (
  options: Readonly<ViteNavigatorOptions> = {},
): Plugin => {
  const {
    app = "src/App.tsx",
    onListening = tellParent,
    routesDir = "src/routes",
  } = options;

  const serve = async (server: Server, https: boolean): Promise<void> => {
    const { base, root } = server.config;
    const api = await createApi({
      location: { base, root, routesDir },
      server,
    });
    // Plugin middlewares run before Vite strips `base`, so mount below it.
    // Connect strips the mount path, so Fastify routes the rest of the URL.
    server.middlewares.use(`${base}__routes`, (request, response) => {
      api.routing(request, response);
    });
    // The port is only known once the server listens, after this hook.
    server.httpServer?.once("listening", () => {
      const address = server.httpServer?.address();
      if (typeof address === "object" && address !== null) {
        const scheme = https ? "https" : "http";
        const pageUrl = `${scheme}://localhost:${String(address.port)}${base}`;
        onListening({ apiUrl: `${pageUrl}__routes`, pageUrl });
      }
    });
  };

  return {
    configurePreviewServer: async (server) => {
      await serve(server, server.config.preview.https !== undefined);
    },
    configureServer: async (server) => {
      await serve(server, server.config.server.https !== undefined);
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
};

export { viteNavigator };
export type { NavigatorUrls, ViteNavigatorOptions };
