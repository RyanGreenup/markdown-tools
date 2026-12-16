import type { InlineConfig, PreviewServer, ViteDevServer } from "vite";

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer, preview } from "vite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { NavigatorUrls } from "../src/index.js";

import { createOpenApiDocument, viteNavigator } from "../src/index.js";

vi.setConfig({ testTimeout: 20_000 });

const PAGE = "export default function Page() { return null; }\n";
const SHELL = "<!DOCTYPE html><html><body>shell</body></html>";

/** The files of a small app, relative to its root. */
const FILES: Readonly<Record<string, string>> = {
  "dist/index.html": SHELL,
  "index.html": SHELL,
  "src/App.js": "export default function App() { return null; }\n",
  "src/routes/[...rest].js": PAGE,
  "src/routes/index.js": PAGE,
  "src/routes/users/[id].js": PAGE,
};

const LISTING = {
  routes: [
    {
      file: "src/routes/[...rest].js",
      params: [{ name: "rest", optional: false, wildcard: true }],
      path: "/*rest",
    },
    { file: "src/routes/index.js", params: [], path: "/" },
    {
      file: "src/routes/users/[id].js",
      params: [{ name: "id", optional: false, wildcard: false }],
      path: "/users/:id",
    },
  ],
};

/** What the hooks started. The tests read it after `beforeAll` has run. */
const started = { api: "", previewOrigin: "", root: "" };
/** What `onListening` received, in the order that the servers started. */
const listening: NavigatorUrls[] = [];
const devServers: ViteDevServer[] = [];
const previewServers: PreviewServer[] = [];

/**
 * Read the first local URL of a server.
 *
 * @param server - A server that is listening.
 * @returns The URL, which ends with the Vite `base`.
 */
const localUrl = (server: PreviewServer | ViteDevServer): string => {
  const [url] = server.resolvedUrls?.local ?? [];
  if (url === undefined) {
    throw new Error("The server is not listening");
  }

  return url;
};

/** Read an event stream until it holds `count` events that are not pings. */
const readEvents = async (count: number): Promise<string[]> => {
  const controller = new AbortController();
  const response = await fetch(`${started.api}/events`, {
    signal: controller.signal,
  });
  const reader = response.body
    ?.pipeThrough(new TextDecoderStream())
    .getReader();
  if (reader === undefined) {
    throw new Error("The event stream has no body");
  }
  let text = "";
  const events = (): string[] =>
    text
      .split("\n\n")
      .slice(0, -1)
      .filter((event) => !event.startsWith("event: ping"));
  while (events().length < count) {
    // oxlint-disable-next-line no-await-in-loop -- each chunk follows the one before it
    const chunk = await reader.read();
    if (chunk.done) {
      break;
    }
    text += chunk.value;
  }
  controller.abort();

  return events();
};

/** Wait until the server holds an open event stream. */
const clientConnected = async (): Promise<void> => {
  await vi.waitFor(async () => {
    const response = await fetch(`${started.api}/reload`, { method: "POST" });

    await expect(response.json()).resolves.toStrictEqual({ clients: 1 });
  });
};

describe("viteNavigator", () => {
  beforeAll(async () => {
    const root = await mkdtemp(path.join(tmpdir(), "vite-navigator-test-"));
    await Promise.all(
      Object.entries(FILES).map(async ([file, content]) => {
        await mkdir(path.dirname(path.join(root, file)), { recursive: true });
        await writeFile(path.join(root, file), content);
      }),
    );
    const shared: InlineConfig = {
      configFile: false,
      logLevel: "silent",
      plugins: [
        viteNavigator({
          app: "src/App.js",
          onListening: (urls) => {
            listening.push(urls);
          },
        }),
      ],
      root,
    };
    const server = await createServer({ ...shared, server: { port: 0 } });
    await server.listen();
    const previewServer = await preview({
      ...shared,
      base: "/docs/",
      preview: { port: 0 },
    });
    devServers.push(server);
    previewServers.push(previewServer);
    Object.assign(started, {
      api: `${localUrl(server)}__routes`,
      previewOrigin: localUrl(previewServer),
      root,
    });
  });

  afterAll(async () => {
    await Promise.all(
      [...devServers, ...previewServers].map(async (server) => {
        await server.close();
      }),
    );
    await rm(started.root, { force: true, recursive: true });
  });

  it("reports the URLs of each server whose port the system chose", () => {
    const origin = started.previewOrigin;

    expect(listening).toStrictEqual([
      { apiUrl: started.api, pageUrl: started.api.replace("__routes", "") },
      { apiUrl: `${origin}__routes`, pageUrl: origin },
    ]);
  });

  describe("the route API of the dev server", () => {
    it("lists each route file with its pattern and params", async () => {
      const response = await fetch(started.api);

      expect(response.headers.get("cache-control")).toBe("no-store");
      await expect(response.json()).resolves.toStrictEqual(LISTING);
    });

    it("lists a route file that was added after the server started", async () => {
      const file = path.join(started.root, "src/routes/about.js");
      await writeFile(file, PAGE);
      const added = await fetch(started.api);
      await rm(file);
      const removed = await fetch(started.api);

      expect(JSON.stringify(await added.json())).toContain("/about");
      await expect(removed.json()).resolves.toStrictEqual(LISTING);
    });

    it("pushes navigate and reload events to an open page", async () => {
      const events = readEvents(3);
      await clientConnected();
      const byFile = await fetch(
        `${started.api}/navigate?file=${encodeURIComponent("src/routes/users/[id].js")}&id=7`,
        { method: "POST" },
      );
      const byRoute = await fetch(`${started.api}/navigate?route=/`, {
        method: "POST",
      });

      await expect(byFile.json()).resolves.toStrictEqual({
        clients: 1,
        href: "/users/7",
        path: "/users/7",
      });
      await expect(byRoute.json()).resolves.toStrictEqual({
        clients: 1,
        href: "/",
        path: "/",
      });
      await expect(events).resolves.toStrictEqual([
        "event: reload\ndata: {}",
        'event: navigate\ndata: {"href":"/users/7","path":"/users/7"}',
        'event: navigate\ndata: {"href":"/","path":"/"}',
      ]);
    });

    it("accepts an absolute file path", async () => {
      const file = path.join(started.root, "src/routes/index.js");
      const response = await fetch(
        `${started.api}/navigate?file=${encodeURIComponent(file)}`,
        { method: "POST" },
      );

      await expect(response.json()).resolves.toMatchObject({ path: "/" });
    });

    it("returns the HTML that the server sends for a route", async () => {
      const response = await fetch(`${started.api}/html?route=/users/:id&id=7`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
      await expect(response.text()).resolves.toContain("shell");
    });

    it.each([
      ["/navigate", 400, "bad_request"],
      ["/navigate?file=a.js&route=/", 400, "bad_request"],
      ["/navigate?file=src/routes/missing.js", 404, "unknown_route"],
      ["/navigate?route=/missing", 404, "unknown_route"],
      ["/navigate?route=/users/:id", 400, "missing_params"],
      ["/navigate?route=/*rest&rest=../x", 400, "invalid_param"],
      ["/navigate?route=/users/:id&id=1&id=2", 400, "bad_request"],
      ["/missing", 404, "not_found"],
    ])("answers POST %s with %i %s", async (endpoint, status, code) => {
      const response = await fetch(started.api + endpoint, { method: "POST" });

      expect(response.status).toBe(status);
      await expect(response.json()).resolves.toMatchObject({ error: { code } });
    });

    it.each([
      { origin: "http://evil.example" },
      { "sec-fetch-site": "cross-site" },
    ])("refuses the cross-site request %j", async (headers) => {
      const response = await fetch(`${started.api}/reload`, {
        headers,
        method: "POST",
      });

      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toMatchObject({
        error: { code: "cross_site" },
      });
    });

    it("serves the OpenAPI document that openapi.json holds", async () => {
      const response = await fetch(`${started.api}/openapi.json`);
      const file = await readFile(
        new URL("../openapi.json", import.meta.url),
        "utf8",
      );
      const committed: unknown = JSON.parse(file);

      // When this fails, run `pnpm run openapi`, then `pnpm run generate` in
      // vite-navigator-client.
      await expect(createOpenApiDocument()).resolves.toStrictEqual(committed);
      await expect(response.json()).resolves.toStrictEqual(committed);
    });

    it("appends the page listener to the app module only", async () => {
      const [server] = devServers;
      const app = await server?.transformRequest("/src/App.js");
      const page = await server?.transformRequest("/src/routes/index.js");

      expect(app?.code).toContain("__routes/events");
      expect(page?.code).not.toContain("__routes/events");
    });
  });

  describe("the route files", () => {
    it("can have other extensions and another directory", async () => {
      const root = path.join(started.root, "site");
      await mkdir(path.join(root, "content/guides"), { recursive: true });
      await writeFile(path.join(root, "content/index.mdx"), "# Home\n");
      await writeFile(path.join(root, "content/guides/intro.md"), "# Intro\n");
      await writeFile(path.join(root, "content/guides/skipped.js"), PAGE);
      const server = await createServer({
        configFile: false,
        logLevel: "silent",
        plugins: [
          viteNavigator({ extensions: ["md", "mdx"], routesDir: "content" }),
        ],
        root,
        server: { port: 0 },
      });
      await server.listen();
      devServers.push(server);
      const response = await fetch(`${localUrl(server)}__routes`);

      await expect(response.json()).resolves.toStrictEqual({
        routes: [
          {
            file: "content/guides/intro.md",
            params: [],
            path: "/guides/intro",
          },
          { file: "content/index.mdx", params: [], path: "/" },
        ],
      });
    });
  });

  describe("the route API of the preview server", () => {
    it("serves the API below the base, and puts the base in each href", async () => {
      const origin = started.previewOrigin;
      const listing = await fetch(`${origin}__routes`);
      const navigation = await fetch(`${origin}__routes/navigate?route=/`, {
        method: "POST",
      });
      const html = await fetch(`${origin}__routes/html?route=/users/:id&id=7`);

      expect(origin).toContain("/docs/");
      await expect(listing.json()).resolves.toStrictEqual(LISTING);
      await expect(navigation.json()).resolves.toStrictEqual({
        clients: 0,
        href: "/docs/",
        path: "/",
      });
      await expect(html.text()).resolves.toContain("shell");
    });
  });
});
