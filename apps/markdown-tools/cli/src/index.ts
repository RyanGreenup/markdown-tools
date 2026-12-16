#!/usr/bin/env node

import type { CommandDef } from "citty";

import tab from "@bomb.sh/tab/citty";
import {
  buildTailwindCss,
  createStandaloneHtml,
  renderJsToHtml,
} from "@ryangreenup/markdown-tools-lib";
import { defineCommand, runMain } from "citty";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { text } from "node:stream/consumers";

const ARG_START_INDEX = 2;

/**
 * Configure the CLI and its subcommands.
 *
 * @returns The configured CLI command definition.
 */
const createCliCommand = (): CommandDef =>
  defineCommand({
    default: "list",
    meta: {
      description: "Tools for working with Markdown and MDX",
      name: "markdown-tools-cli",
      version: "0.0.1",
    },
    subCommands: {
      list: defineCommand({
        args: {
          message: {
            default: "hello",
            description: "Message to print.",
            type: "string",
          } as const,
        },
        meta: {
          description: "Run the command.",
          name: "list",
        },
        run: ({ args }) => {
          console.log(args.message);
        },
      }),
      render: defineCommand({
        args: {
          "base-dir": {
            description:
              "Directory that relative imports resolve against. Defaults to the file's folder, or the working directory when reading stdin.",
            type: "string",
          } as const,
          tailwind: {
            default: false,
            description:
              "Include the Tailwind CSS for the classes that the HTML uses. Implies --standalone.",
            type: "boolean",
          } as const,
          standalone: {
            default: false,
            description:
              "Print a complete HTML document instead of a fragment.",
            type: "boolean",
          } as const,
          file: {
            description:
              "JavaScript compiled from MDX, with Solid JSX left in place. Omit it to read stdin.",
            required: false,
            type: "positional",
          } as const,
        },
        meta: {
          description: "Render JavaScript compiled from MDX to HTML.",
          name: "render",
        },
        run: async ({ args }) => {
          const { file } = args;
          const source =
            file === undefined
              ? await text(process.stdin)
              : await readFile(file, "utf8");
          const baseDir =
            args["base-dir"] ??
            (file === undefined ? process.cwd() : path.dirname(file));

          const html = await renderJsToHtml({ baseDir, source });
          if (!args.standalone && !args.tailwind) {
            console.log(html);

            return;
          }
          const css = args.tailwind ? [await buildTailwindCss({ html })] : [];
          console.log(createStandaloneHtml({ body: html, css }));
        },
      }),
    },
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
  // Registers the `complete <shell>` subcommand used by the mise enter hooks.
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
