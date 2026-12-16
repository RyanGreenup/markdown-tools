# Vite Navigator

## Overview

A Vite plugin that exposes an API which can navigate Vite to a route given a
file name, useful for preview plugins in editors.

The API is served by `vite` (dev) and by `vite preview` (the built app). The
routes come from `filesystem-routing`, so the app must use its file-system route
convention.

## Usage

```ts
// vite.config.ts
import { viteNavigator } from "@ryangreenup/vite-navigator";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [viteNavigator()],
});
```

| Option       | Default              | Meaning                                                   |
| ------------ | -------------------- | --------------------------------------------------------- |
| `routesDir`  | `src/routes`         | Route directory, relative to the Vite root.               |
| `extensions` | `js jsx ts tsx tsrx` | Extensions of the route files, without a dot.             |
| `app`        | `src/App.tsx`        | App module that receives the page listener (see "Pages"). |

## Astro

For an Astro site, use the integration, not the Vite plugin:

```js
// astro.config.mjs
import starlight from "@astrojs/starlight";
import { astroNavigator } from "@ryangreenup/vite-navigator/astro";
import { defineConfig } from "astro/config";

export default defineConfig({
  integrations: [astroNavigator(), starlight({ title: "Docs" })],
});
```

The integration is active for `astro dev` only. It serves the same API, adds the
page listener to every page, and reports the port when Astro listens.

The defaults fit Starlight: the routes are the `md` and `mdx` files of
`src/content/docs`. For the pages of Astro itself, pass
`{ routesDir: "src/pages", extensions: ["astro", "md", "mdx"] }`. The options
are those of the plugin, without `app`.

The route of a file comes from its path. A page that sets `slug` in its
frontmatter has another URL, so the API sends the browser to the wrong page.

## The port

`onListening` is called with `{ apiUrl, pageUrl }` when the server listens,
which is when its port is known. Use it to start Vite on port 0:

```ts
const server = await createServer({
  plugins: [
    viteNavigator({ onListening: ({ apiUrl }) => console.log(apiUrl) }),
  ],
  server: { port: 0 },
});
await server.listen();
```

Without the option, the plugin sends the URLs to the process that spawned Vite
with an IPC channel, and stops Vite when that process goes away.
`vite-navigator serve` starts Vite in this way, so the app doesn't need config
for it. When Vite has no such parent, nothing happens.

The URLs use `localhost`, so the server must listen on a local address.

## Endpoints

The endpoints are under `<base>__routes`.

| Request                              | Result                                          |
| ------------------------------------ | ----------------------------------------------- |
| `GET /`                              | `{ routes: [{ file, path, params }] }`          |
| `POST /navigate?file=...`            | Sends every open page to the route of the file. |
| `POST /navigate?route=...`           | Sends every open page to the route.             |
| `GET /html?file=...` or `?route=...` | The HTML that the server sends for the page.    |
| `POST /reload`                       | Fully reloads every open page.                  |
| `GET /events`                        | The event stream that the page listener reads.  |
| `GET /openapi.json`                  | The OpenAPI document of these endpoints.        |

`file` is relative to the Vite root, or absolute. `route` is a pattern from the
listing, such as `/users/:id`. Query params with the same names fill the dynamic
segments:

```sh
curl -X POST 'localhost:5173/__routes/navigate?file=src/routes/users/%5Bid%5D.tsx&id=1'
# {"href":"/users/1","path":"/users/1","clients":1}
```

An error is `{ error: { code, message, ...details } }` with a 4xx or 5xx status.
A request that a page on another site sends is refused.

## OpenAPI

The API is a Fastify app. Each endpoint has a JSON schema in `src/schemas.ts`,
and `@fastify/swagger` builds the OpenAPI document from the schemas.
`openapi.json` holds that document, and `vite-navigator-client` generates its
code from it. After a change to an endpoint or a schema, write the file again:

```sh
pnpm run openapi
```

A test fails when `openapi.json` does not match the endpoints.

## Pages

The plugin appends a small listener to the app module. The listener reads
`/events` and obeys `navigate` and `reload`. It is also in the built app, so
that `vite preview` can drive open pages. Navigation is a full page load.

`GET /html` returns what the server sends. For an app that renders in the
browser, that is the app shell, not the rendered page.

## Minimum Working Example

A more minimal implementation may look like:

```ts
import type { ServerResponse } from "node:http";
import type { Connect, Plugin } from "vite";

import { PageFileSystemRouter } from "filesystem-routing";
import { DEFAULT_EXTENSIONS } from "filesystem-routing/vite";
import { relative, resolve } from "node:path";

/** Appended to the app module: obeys navigate/reload events pushed by the server. */
const CLIENT = `
if (!import.meta.env.SSR)
  (window.__routeApi ??= new EventSource(import.meta.env.BASE_URL + "__routes/events")).onmessage = (e) =>
    e.data === "reload" ? location.reload() : location.assign(e.data);
`;

/**
 * Serves a route API from `vite` (dev) and `vite preview` (build):
 *
 * - `GET  /__routes`                        lists `{ "<route file>": "<route path>" }`
 * - `POST /__routes/navigate?file=|route=`  navigates every open page
 * - `GET  /__routes/html?file=|route=`      returns the HTML served for that page
 * - `POST /__routes/refresh`                fully reloads every open page
 *
 * `file` is relative to the Vite root. Dynamic segments are filled from
 * same-named query params: `?file=src/routes/users/[id].tsx&id=1`.
 */
export function routeGraph(dir = "src/routes", app = "src/App.tsx"): Plugin {
  let root: string;
  const pages = new Set<ServerResponse>();
  const push = (data: string) => {
    for (const page of pages) page.write(`data: ${data}\n\n`);
    return { pages: pages.size };
  };

  const graph = async () => {
    const router = new PageFileSystemRouter({
      dir: resolve(root, dir),
      extensions: DEFAULT_EXTENSIONS,
    });
    const routes = await router.getRoutes();
    return Object.fromEntries(
      routes.map((r) => [relative(root, r.$component?.src ?? ""), r.path]),
    );
  };

  /** Resolves `?file=` or `?route=` to a concrete URL path; a missing param stays in as `:name`. */
  const target = async (query: URLSearchParams) => {
    const file = query.get("file");
    const route = file
      ? (await graph())[relative(root, resolve(root, file))]
      : query.get("route");
    return route?.replace(
      /[:*](\w+)\??/g,
      (segment, name) => query.get(name) ?? segment,
    );
  };

  const handle = async (req: Connect.IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const json = (body: unknown, status = 200) =>
      res
        .writeHead(status, { "Content-Type": "application/json" })
        .end(JSON.stringify(body, null, 2));

    switch (`${req.method} ${url.pathname}`) {
      case "GET /":
        return json(await graph());
      case "GET /events":
        res
          .writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
          })
          .flushHeaders();
        pages.add(res);
        return res.on("close", () => pages.delete(res));
      case "POST /refresh":
        return json(push("reload"));
      case "POST /navigate":
      case "GET /html": {
        const path = await target(url.searchParams);
        if (!path || !/^\/(?!\/)[^:*\s]*$/.test(path)) {
          return json(
            { error: "unknown file, or missing route or route param", path },
            400,
          );
        }
        if (req.method === "POST") return json({ path, ...push(path) });
        const page = await fetch(`http://${req.headers.host}${path}`);
        return res
          .writeHead(page.status, { "Content-Type": "text/html" })
          .end(await page.text());
      }
      default:
        return json({ error: "not found" }, 404);
    }
  };
  const serve = (server: { middlewares: Connect.Server }) => {
    server.middlewares.use(
      "/__routes",
      (req, res, next) => void handle(req, res).catch(next),
    );
  };

  return {
    name: "route-graph",
    async configResolved(config) {
      root = config.root;
      // Config is resolved per environment and reloaded for prerendering: print once per process tree.
      if (process.env.ROUTE_GRAPH_PRINTED) return;
      process.env.ROUTE_GRAPH_PRINTED = "1";
      console.log(JSON.stringify(await graph(), null, 2));
    },
    transform: (code, id) =>
      id === resolve(root, app) ? { code: code + CLIENT, map: null } : null,
    configureServer: serve,
    configurePreviewServer: serve,
  };
}
```
