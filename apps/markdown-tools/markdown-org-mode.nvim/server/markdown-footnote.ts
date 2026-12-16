// Writing a footnote: the reference where the cursor is, the definition below.
//
// The definition is written with its label alone on a line and the content
// indented under it:
//
//     Some prose[^a1b2c3d] here.
//
//     [^a1b2c3d]:
//         The footnote content.
//
// rather than the compact `[^a1b2c3d]: The footnote content.`. Both parse to
// the same `footnoteDefinition`, and the compact one is the commoner spelling,
// but only this one is a region ./markdown-region.ts can hand to the popup
// editor: every region there is a run of whole lines carrying one uniform
// prefix, and a label on the first line only is not that. Written this way the
// definition has the same shape as a list item - an anchor line, then an
// indented body - and `markdown.footnote.get` needs no new machinery at all.
//
// The key is a hash of the content rather than a counter, so the same note
// written in two documents gets the same name and a test can assert on it. It
// is not a counter for a second reason: a `[^1]` renumbering as the document
// grows makes every reference to it stale, whereas a hash is stable for as long
// as the content is.
//
// As everywhere else here the text is edited, never re-serialized - see the
// header of ./markdown-list.ts for why.

import { createHash } from "node:crypto";
import { visit } from "unist-util-visit";
import { err, ok, type Result } from "neverthrow";
import { parseTree } from "./parse/document.ts";
import { hasPosition } from "./markdown-heading.ts";
import { apply_text_edits, insert_edit, type Insertion, is_blank } from "./markdown-edits.ts";

/** How far a definition's body is indented. Four spaces, which every parser reads. */
const BODY_INDENT = 4;

/** The default width of a key, in hex characters, when the client names none. */
const DEFAULT_KEY_LENGTH = 7;

export interface InsertFootnoteOptions {
  /** The markdown text to act on */
  md_text: string;
  /** Line to act on. 1-indexed, matching mdast positions - the first line is 1, not 0 */
  start_line: number;
  /** Column the reference is written at, 0-indexed as the LSP counts it */
  character: number;
  /** What the footnote says. Empty is refused: an empty note is a stray marker. */
  content: string;
  /** How many hex characters of the hash to use. Widened on a collision. */
  key_length?: number | undefined;
}

/** An insertion that also says what the footnote ended up being called. */
export interface FootnoteInsertion extends Insertion {
  key: string;
}

/**
 * Every footnote name already spoken for in `md_text`.
 *
 * Taken off the tree rather than off the text, so a `[^x]` inside a fenced
 * block - which renders as the literal characters and defines nothing - does
 * not reserve a name.
 *
 * References are collected as well as definitions, but only resolved ones are
 * there to collect: a `[^x]` with no definition under it is not a reference at
 * all, only text that looks like one, and it reserves nothing. That is the
 * right answer anyway. Two definitions may not share a name, which is what this
 * set is for, and a stray marker is not a definition.
 */
export function collect_footnote_keys(md_text: string): Set<string> {
  const ast = parseTree(md_text);
  const taken = new Set<string>();

  visit(ast, "footnoteDefinition", (node) => {
    taken.add(node.identifier);
  });
  visit(ast, "footnoteReference", (node) => {
    taken.add(node.identifier);
  });

  return taken;
}

/**
 * A name for a footnote saying `content`, not already in `taken`.
 *
 * A prefix of the content's digest, widened a character at a time while
 * something else holds it. Widening cannot resolve a collision between two
 * notes whose content is identical - every prefix of one digest is a prefix of
 * the other - so that case falls back to counting, the way `ensure_block_id` in
 * ./markdown-code-block-output.ts names a second block of the same language.
 */
export function footnote_key(content: string, taken: Set<string>, length: number): string {
  const digest = createHash("sha256").update(content).digest("hex");
  const first = Math.min(Math.max(length, 1), digest.length);

  for (let width = first; width <= digest.length; width++) {
    const candidate = digest.slice(0, width);
    if (!taken.has(candidate)) return candidate;
  }

  const stem = digest.slice(0, first);
  let counter = 2;
  while (taken.has(`${stem}-${String(counter)}`)) counter++;
  return `${stem}-${String(counter)}`;
}

/**
 * The line the definition goes before: one past the end of the top-level block
 * the cursor is in, or the cursor's own line when it is between blocks.
 *
 * Top-level, not the innermost node: a definition indented under a list item is
 * read as part of that item rather than as a definition, so a footnote taken
 * from inside a list still has to clear the whole list. This is the "next
 * available block below the paragraph" - as near the reference as a definition
 * can legally sit. Returned 0-indexed.
 */
export function definition_line(md_text: string, start_line: number): number {
  const ast = parseTree(md_text);
  if (ast.type !== "root") return start_line - 1;

  for (const child of ast.children) {
    if (!hasPosition(child)) continue;
    if (child.position.start.line <= start_line && start_line <= child.position.end.line) {
      return child.position.end.line;
    }
  }

  return start_line - 1;
}

/**
 * Writes a footnote, returning the minimal set of LSP edits, the name it chose
 * and where the cursor should end up.
 *
 * Two edits: the reference at the cursor, and the definition below it. They
 * cannot overlap - the definition always lands on a later line than the
 * reference - and because it lands below, the reference's own line does not
 * move, so the cursor comes back just past what was written and the author can
 * carry on with the sentence.
 *
 * @returns The insertion, or why none was made: a line below 1, a line past the
 * end of the document, or empty content.
 */
export function markdownFootnoteInsertEdits(
  options: InsertFootnoteOptions,
): Result<FootnoteInsertion, string> {
  const { md_text, start_line, character, content } = options;

  if (start_line < 1) {
    return err(
      "Line number must be >= 1, note the first line is 1, not 0 as the AST uses a 1-index",
    );
  }

  const body = content.trim();
  if (body === "") return err("A footnote needs something to say");

  const lines = md_text.split("\n");
  const cursor_line = lines[start_line - 1];
  if (cursor_line === undefined) return err(`Line ${start_line} is not in the document`);

  const key = footnote_key(
    body,
    collect_footnote_keys(md_text),
    options.key_length ?? DEFAULT_KEY_LENGTH,
  );
  const reference = `[^${key}]`;

  // Clamped rather than refused: a cursor past the end of a line is what
  // insert mode leaves behind at the end of one, and the reference belongs at
  // the end there just as much as it does anywhere else.
  const column = Math.min(Math.max(character, 0), cursor_line.length);

  const at = definition_line(md_text, start_line);
  const before = lines[at - 1];
  const after = lines[at];
  // A definition pressed against the block above reads as part of it, and one
  // pressed against the block below runs the two together, so a non-blank
  // neighbour on either side earns a blank line. Same rule the admonition
  // insert follows, and for the same reason.
  const blank_before = at > 0 && before !== undefined && !is_blank(before);
  const blank_after = after !== undefined && !is_blank(after);

  const definition = [
    ...(blank_before ? [""] : []),
    `[^${key}]:`,
    ...body.split("\n").map((line) => (is_blank(line) ? "" : `${" ".repeat(BODY_INDENT)}${line}`)),
    ...(blank_after ? [""] : []),
  ];

  const cursor = { line: start_line - 1, character: column };
  const reference_edit = { range: { start: cursor, end: cursor }, newText: reference };
  const definition_edit = insert_edit(lines, at, definition).edit;

  // The two normally sit on different lines, and the definition on the later
  // one, so they cannot overlap. They do land on the same position in one case:
  // the cursor at the end of the last line of a file with no trailing newline,
  // where `line_range` has nowhere past the end to clamp the definition to.
  // Which of two inserts at one position goes first is then up to whoever
  // applies them - this server sorts one way, Neovim's own `apply_text_edits`
  // the other - so they are merged into a single edit rather than left to it.
  const collides =
    definition_edit.range.start.line === cursor.line &&
    definition_edit.range.start.character === cursor.character;

  return ok({
    edits: collides
      ? [{ ...definition_edit, newText: reference + definition_edit.newText }]
      : [reference_edit, definition_edit],
    key,
    line: cursor.line,
    character: column + reference.length,
  });
}

/**
 * Writes a footnote, returning the whole rewritten document.
 *
 * Equivalent to applying `markdownFootnoteInsertEdits`, which is how it is
 * implemented. Prefer the edits where you can: they say what changed.
 */
export function markdownFootnoteInsert(options: InsertFootnoteOptions): Result<string, string> {
  return markdownFootnoteInsertEdits(options).map((insertion) =>
    apply_text_edits(options.md_text, insertion.edits),
  );
}
