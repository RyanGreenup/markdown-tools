import type { InlineConfig, Plugin, ViteDevServer } from "vite";

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "vite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { NavigatorUrls } from "../src/index.js";

import { astroNavigator } from "../src/astro.js";

vi.setConfig({ testTimeout: 20_000 });

/** The pages of a small Starlight site, relative to its root. */
const PAGES = [
  "src/content/docs/index.mdx",
  "src/content/docs/guides/example.md",
];

/** What the integration did, and the server that plays the part of Astro. */
const astro = {
  listening: new Array<NavigatorUrls>(),
  plugins: new Array<Plugin>(),
  root: "",
  scripts: new Array<string>(),
  servers: new Array<ViteDevServer>(),
};

/**
 * Run the config hook of the integration, as Astro does for a command.
 *
 * @param command - The Astro command, such as `dev` or `build`.
 * @returns The integration, whose other hooks the caller can run.
 */
const setUp = (command: string): ReturnType<typeof astroNavigator> => {
  const integration = astroNavigator({
    onListening: (urls) => {
      astro.listening.push(urls);
    },
  });
  integration.hooks["astro:config:setup"]({
    command,
    config: { base: "/docs" },
    injectScript: (_stage, content) => {
      astro.scripts.push(content);
    },
    updateConfig: (config) => {
      astro.plugins.push(...config.vite.plugins);
    },
  });

  return integration;
};

describe("astroNavigator", () => {
  beforeAll(async () => {
    const root = await mkdtemp(path.join(tmpdir(), "vite-navigator-astro-"));
    await Promise.all(
      PAGES.map(async (page) => {
        await mkdir(path.dirname(path.join(root, page)), { recursive: true });
        await writeFile(path.join(root, page), "# Page\n");
      }),
    );
    const integration = setUp("dev");
    // Astro runs Vite in middleware mode, so Vite has no HTTP server.
    const config: InlineConfig = {
      appType: "custom",
      base: "/docs/",
      configFile: false,
      logLevel: "silent",
      plugins: astro.plugins,
      root,
      server: { middlewareMode: true },
    };
    astro.root = root;
    astro.servers.push(await createServer(config));
    integration.hooks["astro:server:start"]({ address: { port: 4321 } });
  });

  afterAll(async () => {
    await Promise.all(
      astro.servers.map(async (server) => {
        await server.close();
      }),
    );
    await rm(astro.root, { force: true, recursive: true });
  });

  it("reports the URLs when Astro listens", () => {
    expect(astro.listening).toStrictEqual([
      {
        apiUrl: "http://localhost:4321/docs/__routes",
        pageUrl: "http://localhost:4321/docs/",
      },
    ]);
  });

  it("adds a page listener that reads the events below the base", () => {
    expect(astro.scripts).toHaveLength(1);
    expect(astro.scripts[0]).toContain(
      'new EventSource("/docs/__routes/events")',
    );
  });

  it("adds nothing for a command other than dev", () => {
    const before = { ...astro, plugins: [...astro.plugins] };
    setUp("build");

    expect(astro.plugins).toStrictEqual(before.plugins);
    expect(astro.scripts).toHaveLength(1);
  });
});
