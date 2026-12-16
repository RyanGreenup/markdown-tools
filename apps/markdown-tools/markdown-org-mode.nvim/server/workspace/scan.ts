/**
 * Reading a workspace off the disk.
 *
 * The one part of the link graph that does I/O, kept apart so the rest can be
 * tested on files that exist only as strings.
 */

import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { posix } from "node:path";
import { promisify } from "node:util";
import { languageOf } from "../parse/document.ts";
import { isDocument, pathToUri } from "./paths.ts";
import type { Workspace } from "./workspace.ts";

const run = promisify(execFile);

/**
 * The most files one workspace folder may contribute.
 *
 * A loose file opened from a home directory makes that whole directory the
 * workspace, and reading all of it would take minutes to answer nothing. Past
 * this the scan stops and says so.
 */
const FILE_LIMIT = 20_000;

/** Folders never worth descending into when git is not there to say what is ignored. */
const SKIPPED = new Set(["node_modules", "target", "dist", "build", "__pycache__"]);

/** Every file git tracks or would track under `root`, or undefined outside a repository. */
async function git_files(root: string): Promise<string[] | undefined> {
  try {
    const { stdout } = await run(
      "git",
      ["-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
      { maxBuffer: 256 * 1024 * 1024 },
    );
    return stdout
      .split("\0")
      .filter((name) => name !== "")
      .map((name) => posix.join(root, name));
  } catch {
    return undefined;
  }
}

/** Every file under `root`, hidden and dependency folders left out. */
async function walked_files(root: string): Promise<string[]> {
  const found: string[] = [];
  const pending = [root];

  while (pending.length > 0 && found.length < FILE_LIMIT) {
    const folder = pending.pop()!;
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name.startsWith(".") || SKIPPED.has(entry.name)) continue;
      const path = posix.join(folder, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile()) found.push(path);
    }
  }
  return found;
}

/** Every file of the workspace folder `root` worth knowing about. */
export async function listFiles(root: string): Promise<{ files: string[]; truncated: boolean }> {
  const files = (await git_files(root)) ?? (await walked_files(root));
  return files.length > FILE_LIMIT
    ? { files: files.slice(0, FILE_LIMIT), truncated: true }
    : { files, truncated: files.length === FILE_LIMIT };
}

/** Read the document at `path` into the workspace. A file that cannot be read is skipped. */
export async function readDocument(workspace: Workspace, path: string): Promise<void> {
  const text = await readFile(path, "utf8").catch(() => undefined);
  if (text !== undefined) workspace.setDocument(path, text, languageOf(pathToUri(path)));
}

/**
 * Fill `workspace` from its folders.
 *
 * `is_open` names the documents the editor holds: their text has already been
 * given by the client and is newer than the disk, so they are not read again.
 */
export async function loadWorkspace(
  workspace: Workspace,
  roots: readonly string[],
  is_open: (path: string) => boolean,
  log: (message: string) => void,
): Promise<void> {
  for (const root of roots) {
    const { files, truncated } = await listFiles(root);
    if (truncated) log(`workspace: ${root} has more than ${String(FILE_LIMIT)} files, the rest are not indexed`);

    const documents: string[] = [];
    for (const file of files) {
      workspace.addFile(file);
      if (isDocument(file) && !is_open(file)) documents.push(file);
    }

    // In batches, so a large workspace does not open thousands of files at once.
    for (let at = 0; at < documents.length; at += 64) {
      await Promise.all(documents.slice(at, at + 64).map((path) => readDocument(workspace, path)));
    }
    log(`workspace: indexed ${String(files.length)} files, ${String(documents.length)} documents under ${root}`);
  }
}
