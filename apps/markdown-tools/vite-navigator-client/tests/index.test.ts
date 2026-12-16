import type { ViteDevServer } from "vite";

import { viteNavigator } from "@ryangreenup/vite-navigator";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "vite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { NavigatorClient } from "../src/index.js";

import { createNavigatorClient, NavigatorApiError } from "../src/index.js";

vi.setConfig({ testTimeout: 20_000 });

const PAGE = "export default function Page() { return null; }\n";

/** The files of a small app, relative to its root. */
const FILES: Readonly<Record<string, string>> = {
  "index.html": "<!DOCTYPE html><html><body>shell</body></html>",
  "src/App.js": "export default function App() { return null; }\n",
  "src/routes/index.js": PAGE,
  "src/routes/users/[id].js": PAGE,
};

/** What the hooks started. The tests read it after `beforeAll` has run. */
const started: { root: string; servers: ViteDevServer[] } = {
  root: "",
  servers: [],
};

/**
 * Build a client for a path of the server that the hooks started.
 *
 * @param pathname - A path below the origin of the server.
 * @returns The client.
 */
const clientAt = (pathname: string): NavigatorClient => {
  const [origin] = started.servers[0]?.resolvedUrls?.local ?? [];
  if (origin === undefined) {
    throw new Error("The server is not listening");
  }

  return createNavigatorClient({ baseUrl: origin + pathname });
};

describe("createNavigatorClient", () => {
  beforeAll(async () => {
    const root = await mkdtemp(path.join(tmpdir(), "vite-navigator-client-"));
    await Promise.all(
      Object.entries(FILES).map(async ([file, content]) => {
        await mkdir(path.dirname(path.join(root, file)), { recursive: true });
        await writeFile(path.join(root, file), content);
      }),
    );
    const server = await createServer({
      configFile: false,
      logLevel: "silent",
      plugins: [viteNavigator({ app: "src/App.js" })],
      root,
      server: { port: 0 },
    });
    await server.listen();
    started.root = root;
    started.servers.push(server);
  });

  afterAll(async () => {
    await Promise.all(
      started.servers.map(async (server) => {
        await server.close();
      }),
    );
    await rm(started.root, { force: true, recursive: true });
  });

  it("lists the routes", async () => {
    await expect(clientAt("__routes").listRoutes()).resolves.toStrictEqual({
      routes: [
        { file: "src/routes/index.js", params: [], path: "/" },
        {
          file: "src/routes/users/[id].js",
          params: [{ name: "id", optional: false, wildcard: false }],
          path: "/users/:id",
        },
      ],
    });
  });

  it("navigates to the route of a file, and fills its params", async () => {
    const navigation = await clientAt("__routes/").navigate({
      file: path.join(started.root, "src/routes/users/[id].js"),
      params: { id: "a b" },
    });

    expect(navigation).toStrictEqual({
      clients: 0,
      href: "/users/a%20b",
      path: "/users/a%20b",
    });
  });

  it("reloads the open pages", async () => {
    await expect(clientAt("__routes").reload()).resolves.toStrictEqual({
      clients: 0,
    });
  });

  it("returns the HTML of a route", async () => {
    const html = await clientAt("__routes").getHtml({
      params: { id: "7" },
      route: "/users/:id",
    });

    expect(html).toContain("shell");
  });

  it("rejects with the code, the status, and the details of an API error", async () => {
    const navigation = clientAt("__routes").navigate({ route: "/users/:id" });

    await expect(navigation).rejects.toBeInstanceOf(NavigatorApiError);
    await expect(navigation).rejects.toMatchObject({
      code: "missing_params",
      details: { missing: ["id"] },
      message: "Missing route params: id",
      status: 400,
    });
  });

  it("rejects when the base URL is not the route API", async () => {
    await expect(clientAt("elsewhere").listRoutes()).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
});
