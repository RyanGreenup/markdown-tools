// Applying LSP text edits to a string.
//
// Real clients apply edits themselves; this exists so the whole-document
// variants in ./markdown-code-block.ts and ./markdown-list.ts can be defined as
// "the edits, applied" rather than as a second implementation of the same
// change, and so tests can assert on a document rather than on a range.

import type { Position as LspPosition, Range, TextEdit } from "vscode-languageserver-protocol";

/**
 * A valid position for the start of `line`.
 *
 * Asking for a line past the end of the document happens routinely: the body of
 * an unterminated code block, and the last section of a file, both end where the
 * file does. Clamping to the end of the last line keeps every emitted range
 * inside the document, which an LSP client is entitled to require.
 */
export function line_start(lines: string[], line: number): LspPosition {
  const last = lines.length - 1;
  if (line > last) return { line: last, character: (lines[last] ?? "").length };
  return { line, character: 0 };
}

/**
 * The range covering `start` up to but not including `end_exclusive`.
 *
 * A whole-lines range: it takes in the newline ending each line, so a
 * replacement has to supply its own. `start === end_exclusive` gives a
 * zero-width range, which inserts rather than replaces.
 */
export function line_range(lines: string[], start: number, end_exclusive: number): Range {
  return { start: line_start(lines, start), end: line_start(lines, end_exclusive) };
}

/**
 * The edits writing something new, and where the cursor wants to be afterwards.
 *
 * Both line and character are 0-indexed, the LSP convention, and name the end
 * of the line that was just written: the point of inserting an empty heading,
 * item or admonition is to type in it.
 */
export interface Insertion {
  edits: TextEdit[];
  line: number;
  character: number;
}

/** Whether `line` holds nothing but whitespace. */
export function is_blank(line: string): boolean {
  return line.trim() === "";
}

/** Leading whitespace, for measuring how far a run of lines is indented. */
const INDENT_PATTERN = /^[ \t]*/;

/** How many columns of leading whitespace `line` has. */
export function indent_of(line: string): number {
  return (INDENT_PATTERN.exec(line)?.[0] ?? "").length;
}

/**
 * An edit inserting whole lines before line `at`, with the line they land on.
 *
 * The insertion point is past the end of the document when it follows the last
 * line of a file with no trailing newline. `line_range` clamps to the end of
 * that line, so the newline the lines are missing has to be written before
 * them instead of after - and they then land one line further down than `at`.
 */
export function insert_edit(
  lines: string[],
  at: number,
  new_lines: string[],
): { edit: TextEdit; line: number } {
  const at_eof = at > lines.length - 1;
  const newText = at_eof
    ? `\n${new_lines.join("\n")}`
    : new_lines.map((line) => `${line}\n`).join("");

  return {
    edit: { range: line_range(lines, at, at), newText },
    line: at_eof ? lines.length : at,
  };
}

/** The offset `position` refers to, clamped to the document. */
export function offset_at(lines: string[], position: LspPosition): number {
  let offset = 0;
  for (let line = 0; line < position.line; line++) {
    offset += (lines[line] ?? "").length + 1;
  }
  return offset + position.character;
}

/**
 * Applies non-overlapping edits to `text`.
 *
 * Back to front, so each edit's offsets still describe the text it was computed
 * against.
 */
export function apply_text_edits(text: string, edits: TextEdit[]): string {
  const lines = text.split("\n");
  const resolved = edits
    .map((edit) => ({
      start: offset_at(lines, edit.range.start),
      end: offset_at(lines, edit.range.end),
      newText: edit.newText,
    }))
    .sort((a, b) => b.start - a.start);

  let out = text;
  for (const edit of resolved) {
    out = out.slice(0, edit.start) + edit.newText + out.slice(edit.end);
  }
  return out;
}
