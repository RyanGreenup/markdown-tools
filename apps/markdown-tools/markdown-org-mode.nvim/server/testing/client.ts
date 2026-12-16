/**
 * A language client for tests: starts the real server as a process, over a
 * real folder of files, and speaks the protocol to it.
 */

import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  createMessageConnection,
  type MessageConnection,
  StreamMessageReader,
  StreamMessageWriter,
} from "vscode-languageserver-protocol/node";
import type { Diagnostic, InitializeResult, Position } from "vscode-languageserver-protocol";

const SERVER = join(dirname(fileURLToPath(import.meta.url)), "..", "markdown-org-mode-lsp.ts");

export interface TestClient {
  connection: MessageConnection;
  /** What the server answered `initialize` with. */
  initialized: InitializeResult;
  /** The uri of the file `name`, a path relative to the project. */
  uri(name: string): string;
  /** Tell the server the editor opened `name`, with `text` or what is on disk. */
  open(name: string, text?: string): void;
  /** Tell the server the editor's copy of `name` now reads `text`. */
  change(name: string, text: string): void;
  /** The parameters for a request just inside the first `needle` of `name`. */
  at(name: string, needle: string, text?: string): { textDocument: { uri: string }; position: Position };
  /** The first diagnostics published for `name` that satisfy `accept`. */
  diagnosticsFor(name: string, accept: (found: Diagnostic[]) => boolean): Promise<Diagnostic[]>;
  /** The diagnostics last published for `name`. */
  diagnostics(name: string): Diagnostic[];
  stop(): Promise<void>;
}

/** Write `files` to a new folder and start the server with that folder as its workspace. */
export async function startServer(
  files: Record<string, string>,
  initializationOptions: unknown = {},
): Promise<TestClient> {
  // Resolved, because some systems keep the temp folder behind a symlink.
  const root = await realpath(await mkdtemp(join(tmpdir(), "markdown-org-mode-")));
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), text);
  }

  const server: ChildProcess = spawn("node", [SERVER], { stdio: ["pipe", "pipe", "ignore"] });
  const connection = createMessageConnection(
    new StreamMessageReader(server.stdout!),
    new StreamMessageWriter(server.stdin!),
  );

  const published = new Map<string, Diagnostic[]>();
  const waiting = new Map<string, ((found: Diagnostic[]) => void)[]>();
  const versions = new Map<string, number>();
  connection.onNotification(
    "textDocument/publishDiagnostics",
    (p: { uri: string; diagnostics: Diagnostic[] }) => {
      published.set(p.uri, p.diagnostics);
      const checks = waiting.get(p.uri) ?? [];
      waiting.delete(p.uri);
      for (const check of checks) check(p.diagnostics);
    },
  );
  connection.onRequest("client/registerCapability", () => null);
  connection.listen();

  const uri = (name: string) => pathToFileURL(join(root, name)).href;
  const root_uri = pathToFileURL(root).href;

  const initialized: InitializeResult = await connection.sendRequest("initialize", {
    processId: process.pid,
    rootUri: root_uri,
    workspaceFolders: [{ uri: root_uri, name: "test" }],
    capabilities: {},
    initializationOptions,
  });
  void connection.sendNotification("initialized", {});

  return {
    connection,
    initialized,
    uri,

    open(name, text = files[name] ?? "") {
      versions.set(name, 1);
      void connection.sendNotification("textDocument/didOpen", {
        textDocument: {
          uri: uri(name),
          languageId: name.endsWith(".mdx") ? "mdx" : "markdown",
          version: 1,
          text,
        },
      });
    },

    change(name, text) {
      const version = (versions.get(name) ?? 1) + 1;
      versions.set(name, version);
      void connection.sendNotification("textDocument/didChange", {
        textDocument: { uri: uri(name), version },
        contentChanges: [{ text }],
      });
    },

    at(name, needle, text = files[name] ?? "") {
      const offset = text.indexOf(needle) + 1;
      const before = text.slice(0, offset).split("\n");
      return {
        textDocument: { uri: uri(name) },
        position: { line: before.length - 1, character: before.at(-1)?.length ?? 0 },
      };
    },

    diagnosticsFor(name, accept) {
      const current = published.get(uri(name));
      if (current !== undefined && accept(current)) return Promise.resolve(current);
      return new Promise((resolve) => {
        const check = (found: Diagnostic[]) => {
          if (accept(found)) resolve(found);
          else waiting.set(uri(name), [...(waiting.get(uri(name)) ?? []), check]);
        };
        waiting.set(uri(name), [...(waiting.get(uri(name)) ?? []), check]);
      });
    },

    diagnostics: (name) => published.get(uri(name)) ?? [],

    async stop() {
      await connection.sendRequest("shutdown").catch(() => undefined);
      void connection.sendNotification("exit");
      connection.dispose();
      server.kill();
      await rm(root, { recursive: true, force: true });
    },
  };
}
