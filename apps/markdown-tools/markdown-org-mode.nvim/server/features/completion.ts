/**
 * Completing what goes inside a link: a path, a heading, a page name, a label.
 *
 * Which of those is wanted is read off the line up to the cursor. That is
 * deliberate: a link being typed is not yet a link, so the parse has nothing
 * to say about it, and the few characters before the cursor say all that is
 * needed.
 */

import { posix } from "node:path";
import type { CompletionItem, Position, Range } from "vscode-languageserver-protocol";
import { DOCUMENT_EXTENSIONS, isDocument, withoutExtension } from "../workspace/paths.ts";
import type { Workspace } from "../workspace/workspace.ts";

/** `CompletionItemKind` values, named: the protocol package exports them only as a namespace. */
const KIND = { file: 17, reference: 18, folder: 19, module: 9 } as const;

/** The most candidates one request returns; a client filters further as the user types. */
const LIMIT = 2000;

/** What is being typed, and the text typed of it so far. */
type Context =
  | { kind: "wiki"; typed: string }
  | { kind: "path"; typed: string; image: boolean }
  | { kind: "label"; typed: string }
  | { kind: "footnote"; typed: string };

/** `[[name` with no `]]` yet. */
const WIKI = /\[\[([^\]|\n]*)$/;
/** `[^key` with no `]` yet. */
const FOOTNOTE = /\[\^([^\]\s]*)$/;
/** `](dest` with no `)` yet, `<` allowed for a destination with spaces. */
const INLINE = /(!?)\[[^\]\n]*\]\(<?([^)>\s]*)$/;
/** `[label]: dest` at the start of a line. */
const DEFINITION = /^\s{0,3}\[[^\]\n]+\]:\s*<?([^>\s]*)$/;
/** `href="dest` or `src='dest` with no closing quote yet. */
const ATTRIBUTE = /\b(href|src|poster)\s*=\s*(["'])([^"'\n]*)$/;
/** `[text][label` with no `]` yet. */
const LABEL = /\]\[([^\]\n]*)$/;

function context_of(before: string): Context | undefined {
  const wiki = WIKI.exec(before);
  if (wiki !== null) return { kind: "wiki", typed: wiki[1] ?? "" };

  const footnote = FOOTNOTE.exec(before);
  if (footnote !== null) return { kind: "footnote", typed: footnote[1] ?? "" };

  const inline = INLINE.exec(before);
  if (inline !== null) return { kind: "path", typed: inline[2] ?? "", image: inline[1] === "!" };

  const definition = DEFINITION.exec(before);
  if (definition !== null) return { kind: "path", typed: definition[1] ?? "", image: false };

  const attribute = ATTRIBUTE.exec(before);
  if (attribute !== null) {
    return { kind: "path", typed: attribute[3] ?? "", image: attribute[1] !== "href" };
  }

  const label = LABEL.exec(before);
  if (label !== null) return { kind: "label", typed: label[1] ?? "" };

  return undefined;
}

/** A destination as it can be written between parentheses: spaces escaped. */
const written = (path: string) => path.replace(/ /g, "%20");

export function completion(
  workspace: Workspace,
  path: string,
  position: Position,
): CompletionItem[] {
  const info = workspace.document(path);
  if (info === undefined) return [];

  const line = info.text.slice(info.line_starts[position.line] ?? 0).split("\n", 1)[0] ?? "";
  const context = context_of(line.slice(0, position.character));
  if (context === undefined) return [];

  /** The range covering the last `length` characters before the cursor. */
  const replacing = (length: number): Range => ({
    start: { line: position.line, character: position.character - length },
    end: position,
  });

  if (context.kind === "label" || context.kind === "footnote") {
    const entries = context.kind === "label" ? info.definitions : info.footnote_definitions;
    const range = replacing(context.typed.length);
    return [...new Set(entries.map((entry) => entry.identifier))].map((identifier) => ({
      label: identifier,
      kind: KIND.reference,
      textEdit: { range, newText: identifier },
    }));
  }

  const hash = context.typed.indexOf("#");
  if (hash !== -1) {
    // After `#`: the headings of whatever the part before it names, or of this
    // document when nothing comes before it.
    const before = context.typed.slice(0, hash);
    const target =
      before === ""
        ? path
        : (() => {
            const found = workspace.resolve(path, {
              kind: context.kind === "wiki" ? "wiki" : "inline",
              destination: before,
            });
            return found?.kind === "file" && found.exists ? found.path : undefined;
          })();
    const range = replacing(context.typed.length - hash - 1);
    return (target === undefined ? [] : (workspace.document(target)?.headings ?? [])).map(
      (heading) => {
        // A wiki link is written with the heading's own words, a path with its anchor.
        const text = context.kind === "wiki" ? heading.text : heading.slug;
        return {
          label: `${"#".repeat(heading.depth)} ${heading.text}`,
          kind: KIND.reference,
          filterText: text,
          sortText: String(heading.span.start).padStart(9, "0"),
          textEdit: { range, newText: text },
        };
      },
    );
  }

  const range = replacing(context.typed.length);
  const root = workspace.rootOf(path);
  const items: CompletionItem[] = [];

  if (context.kind === "wiki") {
    for (const file of workspace.allFiles()) {
      if (!isDocument(file) || file === path) continue;
      const name = withoutExtension(posix.basename(file), DOCUMENT_EXTENSIONS);
      items.push({
        label: name,
        kind: KIND.file,
        detail: root === undefined ? file : posix.relative(root, file),
        textEdit: { range, newText: name },
      });
      if (items.length >= LIMIT) break;
    }
    return items;
  }

  // A path. From the root when the user has typed a leading `/`, which is also
  // how a site route is written, so routes are offered in that case.
  const rooted = context.typed.startsWith("/");
  const here = posix.dirname(path);
  for (const file of workspace.allFiles()) {
    if (file === path) continue;
    const document = isDocument(file);
    // An image wants an asset; anything else is most likely another document,
    // so those are listed first and assets after.
    const preferred = context.image ? !document : document;

    let text: string;
    // An asset has a route too: `public/logo.svg` is served at `/logo.svg`.
    const route = rooted ? workspace.routes?.toRoute(file) : undefined;
    if (route !== undefined) text = route;
    else if (rooted) text = `/${posix.relative(root ?? here, file)}`;
    else text = posix.relative(here, file);
    // Keep the `./` the user began with, or filtering would hide every candidate.
    if (context.typed.startsWith("./") && !text.startsWith(".")) text = `./${text}`;

    items.push({
      label: text,
      kind: document ? KIND.file : KIND.module,
      detail: route === undefined ? undefined : posix.relative(root ?? here, file),
      sortText: `${preferred ? "0" : "1"}${text}`,
      filterText: text,
      textEdit: { range, newText: written(text) },
    });
    if (items.length >= LIMIT) break;
  }
  return items;
}
