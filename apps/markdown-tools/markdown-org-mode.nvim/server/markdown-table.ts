// Editing a GFM table: lining its pipes back up, and adding a row or a column.
//
// The table is found here - prettier has no notion of a cursor - but the layout
// is prettier's, and only the table's own lines reach it. An insert is that
// same reformat with a step in front: the table is taken apart into cells, an
// empty one is added, and it goes back through the formatter. Cells are sliced
// from the source, so wikilinks, math and escaped pipes survive the move.

import { parseTree } from "./parse/document.ts";
import { visit } from "unist-util-visit";
import type { AlignType, Table, TableCell, TableRow } from "mdast";
import { err, ok, type Result } from "neverthrow";
import type { TextEdit } from "vscode-languageserver-protocol";
import {
  insert_edit,
  type Insertion,
  is_blank,
  line_range,
  offset_at,
} from "./markdown-edits.ts";
import { formatMarkdown } from "./markdown-format.ts";
import { hasPosition, type WithPosition } from "./markdown-heading.ts";
import { marker_at, select_list_item } from "./markdown-list.ts";

export interface TableOptions {
  /** The markdown text to act on */
  md_text: string;
  /** Line to act on. 1-indexed, matching mdast positions - the first line is 1, not 0 */
  start_line: number;
}

export interface TableColumnOptions extends TableOptions {
  /** Column on `start_line` to act after. 0-indexed, as the LSP counts characters. */
  character: number;
}

export interface TableCreateOptions extends TableOptions {
  /** How many columns the table gets. The header is a row of its own, not one of `rows`. */
  columns: number;
  /** How many body rows below the delimiter row. Zero is a legal table. */
  rows: number;
}

/** Bounds on a created table, so a typo at the prompt cannot write a thousand columns. */
const MAX_COLUMNS = 64;
const MAX_ROWS = 1000;

/** The narrowest delimiter cell carrying an alignment. Prettier widens it to the column. */
const DELIMITERS: Record<string, string> = { left: ":--", right: "--:", center: ":-:" };

/** The table containing `start_line`. Tables do not nest, so the first match is the only one. */
function table_at(md_text: string, start_line: number): Result<WithPosition<Table>, string> {
  const ast = parseTree(md_text);
  if (ast.type !== "root") {
    return err(`Expected the parsed document to be a root node, got "${ast.type}"`);
  }

  let found: WithPosition<Table> | undefined;
  visit(ast, "table", (node) => {
    if (found !== undefined || !hasPosition(node)) return;
    if (node.position.start.line <= start_line && start_line <= node.position.end.line) {
      found = node;
    }
  });

  return found === undefined ? err(`Line ${start_line} is not in a table`) : ok(found);
}

/**
 * Whether `start_line` is inside a table.
 *
 * The question the code-action menu asks. Computing an insert's edits answers it
 * too, but only by running the document through prettier for something the parse
 * already knows, and a menu is offered far more often than it is used.
 */
export function isInTable(md_text: string, start_line: number): boolean {
  return start_line >= 1 && table_at(md_text, start_line).isOk();
}

/**
 * The edits that replace `table`'s lines with `rebuilt` laid out by prettier, or
 * with its own source reformatted when there is nothing to insert.
 *
 * Whatever the first line carries before its first pipe - list indent, `> ` - is
 * stripped before prettier, which would read either as something other than a
 * bare table, and put back after. No edits when the result already matches, so a
 * keypress on a tidy table costs no undo step. Errors carry prettier's message.
 */
async function table_edits(
  md_text: string,
  lines: string[],
  table: WithPosition<Table>,
  rebuilt?: string,
): Promise<Result<TextEdit[], string>> {
  const { start, end } = table.position;
  const range = line_range(lines, start.line - 1, end.line);
  const replaced = md_text.slice(offset_at(lines, range.start), offset_at(lines, range.end));

  const first_line = lines[start.line - 1] ?? "";
  const pipe = first_line.indexOf("|");
  const prefix = pipe === -1 ? "" : first_line.slice(0, pipe);
  const strip = (line: string) => (line.startsWith(prefix) ? line.slice(prefix.length) : line);

  // Always as Markdown, whatever the document is. The table is formatted on
  // its own, so nothing around it needs MDX to be read, and prettier's MDX
  // parser rounds a ragged table differently: it widens the delimiter row to
  // the longest row, where Markdown keeps the header's width. One answer for
  // both languages is the point of this server.
  const formatted = await formatMarkdown(
    rebuilt ?? replaced.split("\n").map(strip).join("\n"),
    "always",
    "markdown",
  );
  if (formatted.isErr()) return err(formatted.error);

  // Prettier always ends with a newline; the one written back is the one that
  // was there, so a table ending a file without one does not gain one.
  const rendered = formatted.value
    .replace(/\n$/, "")
    .split("\n")
    .map((line) => prefix + line)
    .join("\n");
  const newText = rendered + (replaced.endsWith("\n") ? "\n" : "");

  return ok(newText === replaced ? [] : [{ range, newText }]);
}

/**
 * Calls `build` with the text, its lines and the table owning `start_line`, or
 * errors with why it cannot: a line below 1, or one outside any table.
 */
async function with_table(
  options: TableOptions,
  build: (
    md_text: string,
    lines: string[],
    table: WithPosition<Table>,
  ) => Promise<Result<TextEdit[], string>>,
): Promise<Result<TextEdit[], string>> {
  const { md_text, start_line } = options;

  if (start_line < 1) {
    return err(
      "Line number must be >= 1, note the first line is 1, not 0 as the AST uses a 1-index",
    );
  }

  const table = table_at(md_text, start_line);
  if (table.isErr()) return err(table.error);

  return build(md_text, md_text.split("\n"), table.value);
}

/**
 * The source text of `cell`, unpadded: spanned from its first child to its last
 * rather than from the cell's own position, which covers the `|` and the spaces
 * either side and whose stripping would eat a trailing escaped `\|`.
 */
function cell_text(md_text: string, lines: string[], cell: TableCell): string {
  const first = cell.children.at(0);
  const last = cell.children.at(-1);
  if (first === undefined || last === undefined) return "";
  if (!hasPosition(first) || !hasPosition(last)) return "";

  // Via line and column rather than `offset`, which unist marks optional.
  const start = offset_at(lines, {
    line: first.position.start.line - 1,
    character: first.position.start.column - 1,
  });
  const end = offset_at(lines, {
    line: last.position.end.line - 1,
    character: last.position.end.column - 1,
  });
  return md_text.slice(start, end);
}

/**
 * A table written one space either side of each cell, for prettier to align.
 *
 * The delimiter row is not a node - a three-line table parses to two rows - so
 * it is rebuilt from `align`, as wide as the header, the row GFM measures by.
 */
function render(rows: string[][], aligns: AlignType[]): string {
  const header = rows[0] ?? [];
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const rule = Array.from(
    { length: header.length },
    (_, column) => DELIMITERS[aligns[column] ?? ""] ?? "---",
  );

  return `${[line(header), line(rule), ...rows.slice(1).map(line)].join("\n")}\n`;
}

/**
 * Which column `character` falls in on `line`: the last cell starting at or
 * before it, so a cursor either side of the pipes clamps to the end column. The
 * delimiter row has no node and falls through to the header above it.
 */
function column_at(table: WithPosition<Table>, line: number, character: number): number {
  const row =
    table.children.find(
      (candidate) =>
        hasPosition(candidate) &&
        candidate.position.start.line <= line &&
        line <= candidate.position.end.line,
    ) ?? table.children[0];
  if (row === undefined) return 0;

  let index = 0;
  row.children.forEach((cell, column) => {
    if (hasPosition(cell) && character >= cell.position.start.column - 1) index = column;
  });
  return index;
}

/**
 * The edits that line up the table owning `start_line` (1-indexed, as mdast
 * counts). Errors if that line is below 1 or outside a table, or if prettier
 * refuses the text.
 */
export async function markdownTableFormatEdits(
  options: TableOptions,
): Promise<Result<TextEdit[], string>> {
  // The source, not a rebuild: with nothing to insert, prettier is being asked
  // about layout alone.
  return with_table(options, (md_text, lines, table) => table_edits(md_text, lines, table));
}

/**
 * The edits that add an empty column after the one the cursor is in.
 *
 * Every row gains a cell, header included, and a short row is padded out to the
 * cursor's column first rather than gaining its cell in the wrong place.
 */
export async function markdownTableInsertColumnEdits(
  options: TableColumnOptions,
): Promise<Result<TextEdit[], string>> {
  const { start_line, character } = options;

  return with_table(options, (md_text, lines, table) => {
    const at = column_at(table, start_line, character) + 1;

    const rows = table.children.map((row: TableRow) => {
      const cells = row.children.map((cell) => cell_text(md_text, lines, cell));
      while (cells.length < at) cells.push("");
      cells.splice(at, 0, "");
      return cells;
    });

    const aligns = [...(table.align ?? [])];
    aligns.splice(at, 0, null);

    return table_edits(md_text, lines, table, render(rows, aligns));
  });
}

/**
 * The edits that add an empty row below the one the cursor is on, as wide as the
 * header. From the header or the delimiter it lands first in the body, there
 * being nowhere above the body for a row to go.
 */
export async function markdownTableInsertRowEdits(
  options: TableOptions,
): Promise<Result<TextEdit[], string>> {
  const { start_line } = options;

  return with_table(options, (md_text, lines, table) => {
    const rows = table.children.map((row: TableRow) =>
      row.children.map((cell) => cell_text(md_text, lines, cell)),
    );

    const index = table.children.findIndex(
      (row) =>
        hasPosition(row) &&
        row.position.start.line <= start_line &&
        start_line <= row.position.end.line,
    );
    // Not found means the delimiter row, which belongs to the header above it.
    const at = index === -1 ? 1 : index + 1;

    rows.splice(at, 0, Array.from({ length: rows[0]?.length ?? 1 }, () => ""));

    return table_edits(md_text, lines, table, render(rows, [...(table.align ?? [])]));
  });
}

/**
 * An empty table's lines, plus where the cursor goes, inserted before line `at`.
 *
 * `indent` is the column the table is written at, which is the content column of
 * the list item holding it, or zero. `separate` asks for a blank line either side
 * where there is not one already, and is not cosmetic off a list: a header written
 * straight under a paragraph is read as another line of that paragraph, and the
 * line directly below the table is read as another row of it.
 *
 * Column two is the first cell's content, which is where `target` in
 * ../lua/markdown_org_mode/table-cells.lua puts a cursor in a blank cell, so
 * `<Tab>` from here steps to the second cell rather than back into the first.
 */
function insert_table(
  lines: string[],
  at: number,
  indent: number,
  table: string[],
  separate: boolean,
): Insertion {
  const before = lines[at - 1];
  const after = lines[at];
  const blank_before = separate && at > 0 && before !== undefined && !is_blank(before);
  const blank_after = separate && after !== undefined && !is_blank(after);

  const pad = " ".repeat(indent);
  const new_lines = [
    ...(blank_before ? [""] : []),
    ...table.map((line) => pad + line),
    ...(blank_after ? [""] : []),
  ];

  const { edit, line } = insert_edit(lines, at, new_lines);

  return { edits: [edit], line: line + (blank_before ? 1 : 0), character: indent + 2 };
}

/**
 * The edits that write an empty table at the cursor, and where its first header
 * cell is.
 *
 * The one table operation with no table to find, so it does not go through
 * `with_table`. It still goes through prettier rather than writing the padded
 * pipes directly: the editor reformats the table under the cursor when insert mode
 * is left, and deriving the layout from the same formatter is what makes that a
 * no-op rather than an undo entry on a table nothing has been typed into yet.
 *
 * A cursor in a list item gets the table indented inside that item, below it, the
 * way an admonition insert does - and there it needs no blank lines, the dedent
 * after it ending the table on its own.
 *
 * @returns The insertion, or why none was made: a line below 1, a size out of
 * bounds, or a cursor already in a table, which has `<M-S-Down>` for this.
 */
export async function markdownTableCreateEdits(
  options: TableCreateOptions,
): Promise<Result<Insertion, string>> {
  const { md_text, start_line, columns, rows } = options;

  if (start_line < 1) {
    return err(
      "Line number must be >= 1, note the first line is 1, not 0 as the AST uses a 1-index",
    );
  }
  if (!Number.isInteger(columns) || columns < 1 || columns > MAX_COLUMNS) {
    return err(`Table columns must be a whole number between 1 and ${MAX_COLUMNS}`);
  }
  if (!Number.isInteger(rows) || rows < 0 || rows > MAX_ROWS) {
    return err(`Table rows must be a whole number between 0 and ${MAX_ROWS}`);
  }
  // Contiguous pipe lines parse as one table, so a table written inside another
  // would merge with it and have its delimiter row read as content.
  if (isInTable(md_text, start_line)) {
    return err(`Line ${start_line} is already in a table`);
  }

  const empty = Array.from({ length: columns }, () => "");
  const formatted = await formatMarkdown(
    render(
      [empty, ...Array.from({ length: rows }, () => empty)],
      Array.from({ length: columns }, () => null),
    ),
  );
  if (formatted.isErr()) return err(formatted.error);
  const table = formatted.value.replace(/\n$/, "").split("\n");

  const lines = md_text.split("\n");

  const item = select_list_item(md_text, start_line);
  if (item.isOk()) {
    const marker = marker_at(lines, item.value.item);
    if (marker !== undefined) {
      return ok(
        insert_table(
          lines,
          item.value.item.position.end.line,
          item.value.item.position.start.column - 1 + marker.width,
          table,
          false,
        ),
      );
    }
  }

  return ok(insert_table(lines, start_line - 1, 0, table, true));
}
