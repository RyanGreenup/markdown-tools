import type { ChildProcess } from "node:child_process";

import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 20_000 });

const PAGE = "export default function Page() { return null; }\n";

/** The files of a small app, relative to its root. */
const FILES: Readonly<Record<string, string>> = {
  "index.html": "<!DOCTYPE html><html><body>shell</body></html>",
  "src/App.js": "export default function App() { return null; }\n",
  "src/routes/index.js": PAGE,
  "src/routes/users/[id].js": PAGE,
  "vite.config.js": [
    'import { viteNavigator } from "@ryangreenup/vite-navigator";',
    'export default { plugins: [viteNavigator({ app: "src/App.js" })] };',
    "",
  ].join("\n"),
};

/**
 * Where the app of the tests goes. It is inside this package, so that the app
 * finds Vite and the plugin in the `node_modules` of this package.
 */
const APPS = path.join(import.meta.dirname, "../node_modules/.e2e");

/** What the hooks started. The tests read it after `beforeAll` has run. */
const started = {
  /** The first line that `serve` printed. */
  line: "",
  root: "",
  servers: new Array<ChildProcess>(),
  /** URL of the route API, from that line. */
  url: "",
};

interface Outcome {
  /** The exit code of the CLI. */
  code: number;
  stderr: string;
  stdout: string;
}

/**
 * Run the built CLI until it exits.
 *
 * @param args - The subcommand and its args.
 * @returns The exit code and the output of the CLI.
 */
const cli = async (args: readonly string[]): Promise<Outcome> => {
  const child = spawn(process.execPath, ["./dist/index.mjs", ...args], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [stdout, stderr, closed] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    once(child, "close"),
  ]);

  const values: unknown[] = closed;

  return { code: Number(values[0]), stderr, stdout };
};

/**
 * Run a subcommand of the built CLI with the URL of the started server.
 *
 * @param args - The subcommand and its args.
 * @returns The exit code and the output of the CLI.
 */
const request = async (args: readonly string[]): Promise<Outcome> => {
  const outcome = await cli([...args, "--url", started.url]);

  return outcome;
};

describe("cli", () => {
  beforeAll(async () => {
    await mkdir(APPS, { recursive: true });
    const root = await mkdtemp(path.join(APPS, "app-"));
    await Promise.all(
      Object.entries(FILES).map(async ([file, content]) => {
        await mkdir(path.dirname(path.join(root, file)), { recursive: true });
        await writeFile(path.join(root, file), content);
      }),
    );
    // No port is given, so Vite listens on one that the system chose.
    const server = spawn(
      process.execPath,
      ["./dist/index.mjs", "serve", root],
      {
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    const lines: unknown[] = await once(createInterface(server.stdout), "line");
    const line = String(lines[0]);
    started.line = line;
    started.root = root;
    started.servers.push(server);
    started.url = /"apiUrl":"(?<url>[^"]+)"/u.exec(line)?.groups?.["url"] ?? "";
  });

  afterAll(async () => {
    for (const server of started.servers) {
      server.kill("SIGKILL");
    }
    await rm(started.root, { force: true, recursive: true });
  });

  it("prints the URLs of the server that `serve` started", () => {
    expect(started.line).toMatch(
      /^\{"apiUrl":"http:\/\/localhost:(?<port>\d+)\/__routes","pageUrl":"http:\/\/localhost:\k<port>\/"\}$/u,
    );
  });

  it("lists the routes as JSON", async () => {
    const { code, stderr, stdout } = await request(["routes"]);

    expect({ code, stderr }).toStrictEqual({ code: 0, stderr: "" });
    expect(JSON.parse(stdout)).toStrictEqual({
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
    const { code, stderr, stdout } = await request([
      "navigate",
      "src/routes/users/[id].js",
      "id=7",
    ]);

    expect({ code, stderr }).toStrictEqual({ code: 0, stderr: "" });
    expect(JSON.parse(stdout)).toStrictEqual({
      clients: 0,
      href: "/users/7",
      path: "/users/7",
    });
  });

  it("navigates to a route pattern", async () => {
    const { code, stderr, stdout } = await request([
      "navigate",
      "--route",
      "/users/:id",
      "id=a=b",
    ]);

    expect({ code, stderr }).toStrictEqual({ code: 0, stderr: "" });
    expect(JSON.parse(stdout)).toMatchObject({ path: "/users/a%3Db" });
  });

  it("prints the HTML of a route", async () => {
    const { code, stderr, stdout } = await request(["html", "--route", "/"]);

    expect({ code, stderr }).toStrictEqual({ code: 0, stderr: "" });
    expect(stdout).toContain("shell");
  });

  it("reloads the open pages", async () => {
    const { code, stderr, stdout } = await request(["reload"]);

    expect({ code, stderr }).toStrictEqual({ code: 0, stderr: "" });
    expect(JSON.parse(stdout)).toStrictEqual({ clients: 0 });
  });

  it.each([
    {
      args: ["navigate", "--route", "/users/:id"],
      stderr: "missing_params: Missing route params: id\n",
    },
    {
      args: ["navigate", "src/routes/missing.js"],
      stderr: "unknown_route: No such route\n",
    },
    {
      args: ["navigate", "--route", "/users/:id", "7"],
      stderr: 'Expected name=value for a route param, got "7"\n',
    },
  ])("exits with 1 and prints the error of $args", async (input) => {
    await expect(request(input.args)).resolves.toStrictEqual({
      code: 1,
      stderr: input.stderr,
      stdout: "",
    });
  });

  it("says so when it cannot reach the route API", async () => {
    const url = "http://localhost:1/__routes";

    await expect(cli(["reload", "--url", url])).resolves.toStrictEqual({
      code: 1,
      stderr: `Could not reach the route API at ${url}\n`,
      stdout: "",
    });
  });

  it.each(["bash", "zsh", "fish", "powershell"])(
    "generates a %s completion script",
    async (shell) => {
      const { code, stderr, stdout } = await cli(["complete", shell]);

      expect({ code, stderr }).toStrictEqual({ code: 0, stderr: "" });
      expect(stdout).toContain("vite-navigator");
    },
  );

  it("stops Vite when `serve` is killed", async () => {
    for (const server of started.servers) {
      // SIGKILL gives `serve` no chance to stop Vite itself.
      server.kill("SIGKILL");
    }

    await vi.waitFor(async () => {
      await expect(fetch(started.url)).rejects.toThrow("fetch failed");
    });
  });
});
