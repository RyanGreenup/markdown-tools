/**
 * Keeping links true when files move.
 *
 * Given where files are going, works out every destination that has to be
 * rewritten: links into a moved file from anywhere, and links out of a moved
 * document to anything that did not move with it. Each link keeps its own
 * manner of speaking: relative stays relative, a leading `./` stays, a link
 * that left `.md` off still leaves it off.
 */

import { posix } from "node:path";
import type { TextEdit } from "vscode-languageserver-protocol";
import type { LinkInfo } from "./extract.ts";
import { DOCUMENT_EXTENSIONS, MODULE_EXTENSIONS, withoutExtension } from "./paths.ts";
import { rangeOf } from "./text.ts";
import { type FileTarget, splitDestination, type Workspace } from "./workspace.ts";

/** One file or folder changing its path. */
export interface Move {
  from: string;
  to: string;
}

/** Where `path` ends up after `moves`: itself, unless it or a folder above it moved. */
export function movedPath(path: string, moves: readonly Move[]): string {
  for (const move of moves) {
    if (path === move.from) return move.to;
    if (path.startsWith(`${move.from}/`)) return move.to + path.slice(move.from.length);
  }
  return path;
}

/**
 * `path` with the part the link never wrote taken off again.
 *
 * `suffix` is what resolving the link had to add. A link that left off an
 * extension keeps leaving one off, whichever extension the file now has; a
 * link that named a folder keeps naming the folder for as long as the file is
 * still its index.
 */
function unsuffixed(path: string, suffix: string, module: boolean): string {
  if (suffix === "") return path;

  if (suffix.startsWith("/")) {
    const name = posix.basename(suffix, posix.extname(suffix));
    const stem = posix.basename(path, posix.extname(path));
    return stem === name ? posix.dirname(path) : path;
  }

  return withoutExtension(path, module ? MODULE_EXTENSIONS : DOCUMENT_EXTENSIONS);
}

/** The destination `link` should have once its document is at `new_from` and its target at `new_to`. */
function rewritten(
  workspace: Workspace,
  text: string,
  link: LinkInfo,
  target: FileTarget,
  new_from: string,
  new_to: string,
): string {
  const { path: written, query, anchor } = splitDestination(link);
  const tail = query + (anchor === undefined ? "" : `#${anchor}`);
  const module = link.kind === "import";

  if (target.via === "wiki") {
    // A bare name follows the file's name; a name with folders in it is kept
    // unambiguous by spelling the whole path from the workspace root.
    const root = workspace.rootOf(new_to);
    const named = written.includes("/")
      ? posix.relative(root ?? posix.dirname(new_to), new_to)
      : posix.basename(new_to);
    return unsuffixed(named, target.suffix, false) + tail;
  }

  if (target.via === "route") {
    const route = workspace.routes?.toRoute(new_to);
    if (route !== undefined) return route + tail;
    // The file left the site: a path from the root is the nearest thing left.
  }

  let path: string;
  if (target.via === "root" || target.via === "route") {
    const root = workspace.rootOf(new_from) ?? workspace.rootOf(new_to) ?? "/";
    path = `/${posix.relative(root, unsuffixed(new_to, target.suffix, module))}`;
  } else {
    path = posix.relative(posix.dirname(new_from), unsuffixed(new_to, target.suffix, module));
    if (path === "") path = ".";
    // An import must say `./`; a link says it only if its author did.
    if (!path.startsWith(".") && (module || written.startsWith("./"))) path = `./${path}`;
  }
  if (written.endsWith("/") && !path.endsWith("/")) path += "/";

  if (module) return path + tail;

  // Written between `<` and `>` a destination may hold spaces as they are;
  // anywhere else a space would end it.
  const angled = text.charAt(link.dest.start - 1) === "<" && text.charAt(link.dest.end) === ">";
  if (link.destination.includes("%")) return encodeURI(path) + tail;
  return (angled ? path : path.replace(/ /g, "%20")) + tail;
}

/**
 * The edits that keep every link pointing where it did, keyed by the path each
 * document has *before* the move, since that is where it still is when the
 * edits are applied.
 */
export function renameEdits(workspace: Workspace, moves: readonly Move[]): Map<string, TextEdit[]> {
  const edits = new Map<string, TextEdit[]>();

  for (const [from, info] of workspace.allDocuments()) {
    const new_from = movedPath(from, moves);

    for (const { link, target } of workspace.linksFrom(from)) {
      if (target.via === "self") continue;

      const new_to = movedPath(target.path, moves);
      if (new_from === from && new_to === target.path) continue;

      const destination = rewritten(workspace, info.text, link, target, new_from, new_to);
      if (destination === link.destination) continue;

      const edit = { range: rangeOf(info.line_starts, link.dest), newText: destination };
      const list = edits.get(from);
      if (list === undefined) edits.set(from, [edit]);
      else list.push(edit);
    }
  }

  return edits;
}
