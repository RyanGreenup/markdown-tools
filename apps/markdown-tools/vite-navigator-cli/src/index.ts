#!/usr/bin/env node

import type {
  NavigateParams,
  NavigatorClient,
} from "@ryangreenup/vite-navigator-client";
import type { CommandDef } from "citty";

import tab from "@bomb.sh/tab/citty";
import {
  createNavigatorClient,
  NavigatorApiError,
} from "@ryangreenup/vite-navigator-client";
import { defineCommand, runMain } from "citty";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import path from "node:path";

const ARG_START_INDEX = 2;

/** Spaces that indent the JSON that a command prints. */
const JSON_INDENT = 2;

/** The route API of a Vite dev server on its default port. */
const DEFAULT_URL = "http://localhost:5173/__routes";

/** The args of a command that names one route. */
interface TargetArgs {
  /** Every positional arg: the route file, then the `name=value` params. */
  _: string[];
  /** A route pattern, which replaces the route file. */
  route?: string | undefined;
}

const urlArg = {
  url: {
    default: DEFAULT_URL,
    description:
      "URL of the route API: the origin of the Vite server, its base, and `__routes`.",
    type: "string",
  },
} as const;

const targetArgs = {
  ...urlArg,
  file: {
    description:
      "Route file, absolute or relative to the Vite root. Omit it when you pass --route. Follow it with a name=value for each dynamic segment.",
    required: false,
    type: "positional",
  },
  route: {
    description: "Route pattern from the listing, such as /users/:id.",
    type: "string",
  },
} as const;

/**
 * Read the route that the args name, and the params that fill it.
 *
 * @param args - The route pattern and the positional args.
 * @returns The target to send to the route API.
 * @throws {Error} When a param is not `name=value`.
 */
const targetOf = (args: Readonly<TargetArgs>): NavigateParams => {
  const [file, ...rest] = args._;
  const byRoute = args.route !== undefined;
  const pairs = byRoute ? args._ : rest;
  const params = Object.fromEntries(
    pairs.map((pair) => {
      const separator = pair.indexOf("=");
      if (separator <= 0) {
        throw new Error(`Expected name=value for a route param, got "${pair}"`);
      }

      return [pair.slice(0, separator), pair.slice(separator + 1)];
    }),
  );

  return {
    params,
    ...(byRoute ? { route: args.route } : {}),
    ...(byRoute || file === undefined ? {} : { file }),
  };
};

/**
 * Send one request to the route API and print its answer.
 *
 * An object is printed as JSON, and HTML is printed as it is. A failure is
 * printed to stderr, and the process then exits with 1.
 *
 * @param url - URL of the route API.
 * @param request - Sends the request with the client.
 */
const answer = async (
  url: string,
  request: (client: NavigatorClient) => Promise<unknown>,
): Promise<void> => {
  try {
    const result = await request(createNavigatorClient({ baseUrl: url }));
    console.log(
      typeof result === "string"
        ? result
        : JSON.stringify(result, undefined, JSON_INDENT),
    );
  } catch (error: unknown) {
    process.exitCode = 1;
    if (error instanceof NavigatorApiError) {
      console.error(`${error.code}: ${error.message}`);
    } else if (error instanceof TypeError) {
      // `fetch` rejects with a TypeError when it cannot connect.
      console.error(`Could not reach the route API at ${url}`);
    } else {
      console.error(error instanceof Error ? error.message : String(error));
    }
  }
};

const routes = defineCommand({
  args: urlArg,
  meta: {
    description: "List each route file with its pattern and params.",
    name: "routes",
  },
  run: async ({ args }) => {
    await answer(args.url, (client) => client.listRoutes());
  },
});

const navigate = defineCommand({
  args: targetArgs,
  meta: {
    description: "Send every open page to a route.",
    name: "navigate",
  },
  run: async ({ args }) => {
    await answer(args.url, (client) => client.navigate(targetOf(args)));
  },
});

const html = defineCommand({
  args: targetArgs,
  meta: {
    description: "Print the HTML that the server sends for a route.",
    name: "html",
  },
  run: async ({ args }) => {
    await answer(args.url, (client) => client.getHtml(targetOf(args)));
  },
});

const reload = defineCommand({
  args: urlArg,
  meta: {
    description: "Fully reload every open page.",
    name: "reload",
  },
  run: async ({ args }) => {
    await answer(args.url, (client) => client.reload());
  },
});

const serve = defineCommand({
  args: {
    port: {
      default: "0",
      description:
        "Port to listen on. The default, 0, lets the system choose a free port.",
      type: "string",
    },
    preview: {
      default: false,
      description: "Serve the built app with `vite preview`.",
      type: "boolean",
    },
    root: {
      description: "Root of the Vite app. Defaults to the working directory.",
      required: false,
      type: "positional",
    },
  } as const,
  meta: {
    description:
      "Start the Vite of the app, and print the URLs of the server as one line of JSON. The Vite config must use the vite-navigator plugin.",
    name: "serve",
  },
  run: async ({ args }) => {
    const root = path.resolve(args.root ?? ".");
    // Run the Vite that the app installed, not one of this package.
    const vite = createRequire(path.join(root, "package.json")).resolve(
      "vite/package.json",
    );
    const child = spawn(
      process.execPath,
      [
        path.join(vite, "../bin/vite.js"),
        ...(args.preview ? ["preview"] : []),
        root,
        "--port",
        args.port,
        "--strictPort",
      ],
      // Stdout is for the URLs only, so the output of Vite goes to stderr.
      // Over the IPC channel, the plugin sends the URLs once Vite listens.
      { stdio: ["inherit", process.stderr, "inherit", "ipc"] },
    );
    child.once("message", (urls) => {
      console.log(JSON.stringify(urls));
    });
    const closed: unknown[] = await once(child, "close");
    // A child that a signal ended has no exit code.
    process.exitCode = typeof closed[0] === "number" ? closed[0] : 1;
  },
});

/**
 * Configure the CLI and its subcommands.
 *
 * @returns The configured CLI command definition.
 */
const createCliCommand = (): CommandDef =>
  defineCommand({
    meta: {
      description:
        "List, navigate to, render, and reload the routes of a Vite app that uses vite-navigator",
      name: "vite-navigator",
      version: "0.0.1",
    },
    subCommands: { html, navigate, reload, routes, serve },
  });

/**
 * Run the CLI command with the provided arguments.
 *
 * @param args - Command line arguments to pass to the CLI.
 * @returns A promise that resolves when the CLI command finishes execution.
 */
const main = async (
  args: string[] = process.argv.slice(ARG_START_INDEX),
): Promise<void> => {
  const command = createCliCommand();
  // Registers the `complete <shell>` subcommand.
  await tab(command);
  await runMain(command, { rawArgs: args });
};

if (import.meta.main) {
  try {
    await main();
  } catch (error: unknown) {
    console.error(error);
    process.exitCode = 1;
  }
}

export { createCliCommand, main };
