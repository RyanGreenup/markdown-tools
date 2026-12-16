// Inserting a GitHub style admonition.
//
// An admonition here is a blockquote whose first line is a callout marker:
//
//     > [!NOTE]
//     > the body
//
// GitHub, Obsidian and a growing pile of static site generators render that;
// CommonMark sees an ordinary blockquote, which is why nothing in mdast names
// it. `isCalloutBlockquote` below is the one place that recognises it, and
// ./markdown-region.ts calls that rather than looking at the text itself.
//
// Where the block lands is the whole of the problem. Three answers, in the
// order they are tried: a selection is wrapped, a cursor inside a list item
// gets a child of that item, and anything else is inserted at the cursor. A
// heading needs no case of its own - "at the cursor" already puts the block
// where the eye is.
//
// As everywhere else here the text is edited, never re-serialized - see the
// header of ./markdown-list.ts for why.

import { err, ok, type Result } from "neverthrow";
import type { Blockquote } from "mdast";
import { marker_at, select_list_item } from "./markdown-list.ts";
import {
  apply_text_edits,
  indent_of,
  insert_edit,
  type Insertion,
  is_blank,
  line_range,
} from "./markdown-edits.ts";

// Re-exported because this is where the type was defined and callers import it
// from here. It lives in ./markdown-edits.ts now, beside the edit helpers that
// build one, so ./markdown-insert.ts can have it without importing a callout.
export type { Insertion };

/**
 * The callout types GitHub renders, which is what a client offers when it has
 * nothing better to offer.
 *
 * Not a closed set: Obsidian knows a dozen more and a theme may define its own,
 * so a client is free to send a name that is not here. What is checked is the
 * shape of the name, below.
 */
export const ADMONITION_TYPES = ["NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION"] as const;

/**
 * A name that can be written between `[!` and `]` and still parse as a callout
 * on the way back in.
 */
const TYPE_PATTERN = /^[A-Za-z][A-Za-z0-9 _-]*$/;

export type AdmonitionType = string;

/**
 * A callout marker at the start of a blockquote's text: `[!NOTE]`,
 * `[!warning]-`, `[!tip] With a title`.
 *
 * Matched against a text node's value, not a source line, so the quote markers
 * and indentation are already gone and `>> [!TIP]` needs no special case. The
 * case is free and the `-`/`+` suffix is Obsidian's fold state; both are
 * accepted on the way in because a document may already contain them.
 */
const CALLOUT_PATTERN = /^\[!([A-Za-z]+)\]([-+]?)(?=[ \t\n]|$)/;

export interface InsertAdmonitionOptions {
  /** The markdown text to act on */
  md_text: string;
  /**
   * Line to act on. 1-indexed, matching mdast positions - the first line is 1,
   * not 0. The cursor's line, or the first line of a selection.
   */
  start_line: number;
  /**
   * Last line of a selection, 1-indexed and inclusive.
   *
   * Its absence is the difference between wrapping and inserting, so a
   * selection of one line still has to set it.
   */
  end_line?: number | undefined;
  /** Which callout to write */
  type: AdmonitionType;
}

/**
 * Whether `value` is a type this server will write.
 *
 * A shape check rather than a membership test, so that a client's own list of
 * callout types works, while `[!NOTE]\n> oops` sent as a type cannot smuggle a
 * second line into the marker.
 */
export function isAdmonitionType(value: unknown): value is AdmonitionType {
  return typeof value === "string" && TYPE_PATTERN.test(value);
}

/**
 * Whether a blockquote is an admonition rather than a quotation.
 *
 * No parser reports a callout as a node of its own - satteri's feature flags
 * have no toggle for it and `markdownToMdast` takes no syntax extension - so
 * this is where the marker is recognised. The tree still does the work: the
 * marker is the head of the blockquote's first text node, with the `>` markers
 * and indentation already stripped by the parser, so `> [!NOTE]`, `>> [!NOTE]`
 * and `>   > [!NOTE]` all arrive here identical.
 *
 * `[!NOTE]` is a shortcut link reference to CommonMark, and stays a text node
 * only because nothing defines it. The lookahead is what keeps `[!weird]stuff`
 * out.
 */
export function isCalloutBlockquote(node: Blockquote): boolean {
  const first = node.children[0];
  if (first === undefined || first.type !== "paragraph") return false;

  const head = first.children[0];
  if (head === undefined || head.type !== "text") return false;

  return CALLOUT_PATTERN.test(head.value);
}

/**
 * A quoted line at `indent`.
 *
 * A blank line loses the trailing space rather than keeping it: `>` alone
 * continues the blockquote, `> ` is the same thing with invisible trailing
 * whitespace that editors and linters strip straight back out.
 */
function quoted(indent: number, content: string): string {
  const pad = " ".repeat(indent);
  return content === "" ? `${pad}>` : `${pad}> ${content}`;
}

/**
 * The selected lines, wrapped in an admonition.
 *
 * The block takes the indentation of its shallowest non-blank line and every
 * line keeps its depth relative to that, so wrapping an indented run does not
 * flatten it. A blank line inside the selection has to be quoted too, or the
 * blockquote would end there and the rest of the selection would fall out of
 * the callout.
 */
function wrap_selection(
  lines: string[],
  first: number,
  last: number,
  type: AdmonitionType,
): Result<Insertion, string> {
  const selected = lines.slice(first, last + 1);
  if (selected.length === 0) return err(`Lines ${first + 1} to ${last + 1} are not in the document`);

  const content = selected.filter((line) => !is_blank(line));
  const indent = content.length === 0 ? 0 : Math.min(...content.map(indent_of));

  // `slice`, not a trim: two trailing spaces are a hard line break, and a
  // wrap is not licence to rewrite what was wrapped.
  const body = selected.map((line) => quoted(indent, is_blank(line) ? "" : line.slice(indent)));
  const new_lines = [quoted(indent, `[!${type}]`), ...body];

  // The range runs to the end of the document when the selection does, and
  // that end has no newline of its own to replace.
  const at_eof = last + 1 > lines.length - 1;
  const newText = at_eof
    ? new_lines.join("\n")
    : new_lines.map((line) => `${line}\n`).join("");

  const cursor_line = first + 1;
  return ok({
    edits: [{ range: line_range(lines, first, last + 1), newText }],
    line: cursor_line,
    character: (new_lines[1] ?? "").length,
  });
}

/**
 * An empty admonition, inserted at `at` and surrounded by whatever blank lines
 * keep it a block of its own.
 *
 * A callout pressed against the paragraph below it swallows that paragraph as
 * lazy continuation, and one pressed against the paragraph above reads as an
 * afterthought, so a non-blank neighbour earns a blank line. Inside a list item
 * the separator is left out: a blank line there makes the whole list loose,
 * which changes how every one of its items renders.
 */
function insert_empty(
  lines: string[],
  at: number,
  indent: number,
  type: AdmonitionType,
  separate: boolean,
): Insertion {
  const before = lines[at - 1];
  const after = lines[at];
  const blank_before = separate && at > 0 && before !== undefined && !is_blank(before);
  const blank_after = separate && after !== undefined && !is_blank(after);

  // The one place a quoted blank line keeps its trailing space: the cursor is
  // about to land on it in insert mode, and `>hello` is not what the next
  // keystroke should produce.
  const body = `${" ".repeat(indent)}> `;
  const new_lines = [
    ...(blank_before ? [""] : []),
    quoted(indent, `[!${type}]`),
    body,
    ...(blank_after ? [""] : []),
  ];

  const { edit, line } = insert_edit(lines, at, new_lines);
  const body_offset = (blank_before ? 1 : 0) + 1;

  return {
    edits: [edit],
    line: line + body_offset,
    character: body.length,
  };
}

/**
 * Writes an admonition, returning the minimal set of LSP edits and where the
 * cursor should end up.
 *
 * @returns The insertion, or why none was made: a line below 1, or a selection
 * outside the document.
 */
export function markdownAdmonitionInsertEdits(
  options: InsertAdmonitionOptions,
): Result<Insertion, string> {
  const { md_text, start_line, end_line, type } = options;

  if (start_line < 1) {
    return err(
      "Line number must be >= 1, note the first line is 1, not 0 as the AST uses a 1-index",
    );
  }

  const lines = md_text.split("\n");
  const first = start_line - 1;

  if (end_line !== undefined) {
    const last = Math.max(first, end_line - 1);
    return wrap_selection(lines, first, last, type);
  }

  // A cursor in a list item asks for a child of that item, at the column the
  // item's own marker declares. Same geometry as `list_extent` in
  // ./markdown-region.ts, which is what the region editor will read back.
  const item = select_list_item(md_text, start_line);
  if (item.isOk()) {
    const context = item.value;
    const marker = marker_at(lines, context.item);
    if (marker !== undefined) {
      return ok(
        insert_empty(
          lines,
          context.item.position.end.line,
          context.item.position.start.column - 1 + marker.width,
          type,
          false,
        ),
      );
    }
  }

  return ok(insert_empty(lines, first, 0, type, true));
}

/**
 * Writes an admonition, returning the whole rewritten document.
 *
 * Equivalent to applying `markdownAdmonitionInsertEdits`, which is how it is
 * implemented. Prefer the edits where you can: they say what changed.
 */
export function markdownAdmonitionInsert(
  options: InsertAdmonitionOptions,
): Result<string, string> {
  return markdownAdmonitionInsertEdits(options).map((insertion) =>
    apply_text_edits(options.md_text, insertion.edits),
  );
}
