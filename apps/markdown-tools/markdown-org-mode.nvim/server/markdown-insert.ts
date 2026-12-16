// Writing a new heading or list item.
//
// Org-mode's two creation keys: `M-RET` writes an item at the same level as the
// one the cursor is in, `M-S-RET` writes one a level deeper. Both are the same
// question asked twice, so both live here and differ only in `InsertRelation`.
//
// Which outline the cursor is in is decided the way ./markdown-shift.ts decides
// it for a promote: a list item wins over the section containing it, because it
// is the closer reading of where the cursor actually is. The one difference is
// what "neither" means. A promote with no outline under it has nothing to move
// and says so; an insert always has something to write, so it falls back to a
// level-1 heading. A bullet is never invented, because a bullet only means
// anything where a list already is.
//
// As everywhere else here the text is edited, never re-serialized - see the
// header of ./markdown-list.ts for why.

import { visit } from "unist-util-visit";
import type { Heading, List, Root } from "mdast";
import { err, ok, type Result } from "neverthrow";
import { parseTree } from "./parse/document.ts";
import {
  hasPosition,
  select_section,
  type WithPosition,
} from "./markdown-heading.ts";
import { isInListItem, type ItemContext, marker_at, select_list_item } from "./markdown-list.ts";
import { apply_text_edits, insert_edit, type Insertion, is_blank } from "./markdown-edits.ts";
import type { NodeKind } from "./markdown-shift.ts";

/** What `marker_at` reports, named so the helpers below can pass one around. */
type Marker = NonNullable<ReturnType<typeof marker_at>>;

const MAX_HEADING_DEPTH = 6;

/** A GFM task marker at the start of an item's content: `[ ] `, `[x] `, `[X] `. */
const TASK_PATTERN = /^\[[ xX]\][ \t]/;

/**
 * Where the new node goes relative to the one under the cursor.
 *
 * A sibling sits at the same level, a child one deeper. Both land after
 * everything nested under the target: a sibling that came before its own
 * predecessor's children would have adopted them.
 */
export type InsertRelation = "sibling" | "child";

export interface InsertOptions {
  /** The markdown text to act on */
  md_text: string;
  /** Line to act on. 1-indexed, matching mdast positions - the first line is 1, not 0 */
  start_line: number;
}

/**
 * The line a new heading in `target`'s subtree goes before: the next heading of
 * equal or shallower depth, or the end of the document.
 *
 * Trailing blank lines are given back, so the new heading sits against the
 * content it follows rather than after the gap that separates two sections.
 * Both the returned line and `lines` are 0-indexed.
 */
function subtree_end(ast: Root, lines: string[], target: WithPosition<Heading>): number {
  const heads: WithPosition<Heading>[] = [];
  visit(ast, "heading", (node) => {
    if (hasPosition(node)) heads.push(node);
  });

  // A setext heading spans two lines, hence the comparison against its end.
  const next = heads.find(
    (h) => h.position.start.line > target.position.end.line && h.depth <= target.depth,
  );

  let at = next === undefined ? lines.length : next.position.start.line - 1;
  const floor = target.position.end.line;
  while (at > floor && is_blank(lines[at - 1] ?? "")) at--;
  return at;
}

/**
 * A new heading of `depth`, written at the end of `target`'s subtree.
 *
 * The blank line before it is not decoration: a heading pressed against the
 * paragraph above it still parses, but nothing else in a markdown document is
 * written that way, and the region editor's section would then start on a line
 * the author did not leave blank.
 */
function insert_heading(lines: string[], at: number, depth: number): Insertion {
  const before = lines[at - 1];
  const blank_before = at > 0 && before !== undefined && !is_blank(before);

  // The trailing space is kept, unlike a quoted blank line: the cursor is about
  // to land past it in insert mode, and `##hello` is not a heading.
  const body = `${"#".repeat(depth)} `;
  const new_lines = [...(blank_before ? [""] : []), body];

  const { edit, line } = insert_edit(lines, at, new_lines);
  return { edits: [edit], line: line + (blank_before ? 1 : 0), character: body.length };
}

/**
 * A heading beside or beneath the one at or above `start_line`.
 *
 * `look_up_for_heading`, so prose belongs to the section above it - the same
 * rule a bare promote follows. Both relations insert at the same place and
 * differ only in how many `#` they write.
 */
function heading_insertion(
  md_text: string,
  start_line: number,
  relation: InsertRelation,
): Result<Insertion, string> {
  const lines = md_text.split("\n");

  return select_section({ md_text, start_line, look_up_for_heading: true }).andThen(
    ({ ast, section }) => {
      const target = section[0];
      if (target === undefined) return err(`No heading found at or above line ${start_line}`);

      // A setext heading's level is its underline, and this module only writes
      // `#` markers. Refusing is ./markdown-heading.ts's answer to the same
      // problem, and for the same reason: the two spellings do not mix.
      if (target.position.start.line !== target.position.end.line) {
        return err(
          `Cannot insert: the heading on line ${target.position.start.line} is a setext heading`,
        );
      }

      const depth = relation === "child" ? target.depth + 1 : target.depth;
      if (depth > MAX_HEADING_DEPTH) {
        return err(
          `Cannot insert a child: heading on line ${target.position.start.line} ` +
            `is already level ${MAX_HEADING_DEPTH}`,
        );
      }

      return ok(insert_heading(lines, subtree_end(ast, lines, target), depth));
    },
  );
}

/**
 * The marker a new item gets, and the column it starts at.
 *
 * A sibling copies the item it sits beside, counting on when the marker is
 * ordered. A child reads its column off a real node the way a demote does: an
 * existing sublist under the item has already declared what one level is worth
 * there, and its own last item declares the number to count from. Only where
 * there is no sublist yet is anything computed, and there the number is forced
 * to 1 - an ordered item may only interrupt a paragraph if it is numbered 1,
 * so `2.` opening a new sublist is not a sublist at all.
 */
function list_marker(
  lines: string[],
  item: WithPosition<ItemContext["item"]>,
  own: Marker,
  relation: InsertRelation,
): { column: number; marker: string } {
  const next_number = (digits: string): string =>
    digits === "" ? "" : String(Number.parseInt(digits, 10) + 1);

  if (relation === "sibling") {
    return {
      column: item.position.start.column - 1,
      marker: `${next_number(own.digits)}${own.style}`,
    };
  }

  const nested = item.children.findLast((child) => child.type === "list") as List | undefined;
  if (nested !== undefined && hasPosition(nested)) {
    const last = nested.children.at(-1);
    const existing = last !== undefined && hasPosition(last) ? marker_at(lines, last) : undefined;
    return {
      column: nested.position.start.column - 1,
      marker:
        existing === undefined ? own.style : `${next_number(existing.digits)}${existing.style}`,
    };
  }

  return {
    column: item.position.start.column - 1 + own.width,
    marker: `${own.digits === "" ? "" : "1"}${own.style}`,
  };
}

/**
 * An item beside or beneath the one owning `start_line`.
 *
 * The insertion point is one past the item's last line, children included -
 * `position` covers a nested list, so this is the end of the whole item.
 *
 * No blank line is written on either side. One there makes the enclosing list
 * loose, which changes how every one of its items renders, and inserting an
 * item is not licence to restyle the list it joins.
 */
function list_insertion(
  md_text: string,
  start_line: number,
  relation: InsertRelation,
): Result<Insertion, string> {
  const lines = md_text.split("\n");

  return select_list_item(md_text, start_line).andThen(({ item }) => {
    const own = marker_at(lines, item);
    if (own === undefined) {
      return err(`No list marker found on line ${item.position.start.line}`);
    }

    const { column, marker } = list_marker(lines, item, own, relation);

    // A task item's sibling is another task, unchecked: copying the `[x]`
    // would write a line that was done before it was written. A child is not
    // one, because a sublist under a task is ordinarily its detail, not more
    // tasks - and `<M-S-CR>` twice writes the task if it was wanted.
    const head = lines[item.position.start.line - 1] ?? "";
    const content = head.slice(item.position.start.column - 1 + own.width);
    const task = relation === "sibling" && TASK_PATTERN.test(content) ? "[ ] " : "";

    const body = `${" ".repeat(column)}${marker} ${task}`;
    const { edit, line } = insert_edit(lines, item.position.end.line, [body]);
    return ok({ edits: [edit], line, character: body.length });
  });
}

/**
 * A level-1 heading at the end of the preamble.
 *
 * Reached when there is neither a list item nor a heading above `start_line`,
 * which is every line of a file before its first heading. The lines above that
 * heading are a section in every way but the marker, so they get treated as
 * one: the new heading lands at the end of them, the same place it would land
 * at the end of a real section, rather than above the paragraph the cursor is
 * on. A sibling of nothing and a child of nothing are the same thing, so both
 * relations arrive here.
 */
function fallback_insertion(md_text: string, lines: string[]): Insertion {
  const ast = parseTree(md_text);

  let first: number | undefined;
  visit(ast, "heading", (node) => {
    if (first === undefined && hasPosition(node)) first = node.position.start.line - 1;
  });

  let at = first ?? lines.length;
  while (at > 0 && is_blank(lines[at - 1] ?? "")) at--;

  const before = lines[at - 1];
  const blank_before = at > 0 && before !== undefined && !is_blank(before);

  const body = "# ";
  const new_lines = [...(blank_before ? [""] : []), body];

  const { edit, line } = insert_edit(lines, at, new_lines);
  return { edits: [edit], line: line + (blank_before ? 1 : 0), character: body.length };
}

/**
 * The edits writing a new node at `start_line`, and where the cursor goes.
 *
 * `kind` is the same three-way choice `markdownShiftEditsFor` takes: `"auto"`
 * reads the document, and the two explicit kinds insist, so a command asked for
 * a list item by name says there is no list rather than quietly writing a
 * heading.
 *
 * @returns The insertion, or why none was made: a line below 1, no list item
 * where one was demanded, a setext heading, or a child of a level-6 heading.
 */
export function markdownInsertEditsFor(
  kind: NodeKind | "auto",
  options: InsertOptions,
  relation: InsertRelation,
): Result<Insertion, string> {
  const { md_text, start_line } = options;

  if (start_line < 1) {
    return err(
      "Line number must be >= 1, note the first line is 1, not 0 as the AST uses a 1-index",
    );
  }

  switch (kind) {
    case "list":
      return list_insertion(md_text, start_line, relation);
    case "heading":
      return heading_insertion(md_text, start_line, relation);
    case "auto":
      break;
    default:
      return err(`Unknown node kind "${String(kind)}"`);
  }

  // The innermost node wins, the same rule a bare promote follows. Asked of
  // the document rather than of `list_insertion`'s result, so a genuine refusal
  // from inside a list item is passed on rather than answered with a heading.
  if (isInListItem(md_text, start_line)) return list_insertion(md_text, start_line, relation);

  // "No heading at or above line N" is the ordinary state of a file before its
  // first heading, so it is the fallback rather than an error. Every other
  // refusal a heading insert can make - setext, already level 6 - is the
  // document's own answer and travels back unchanged.
  if (select_section({ md_text, start_line, look_up_for_heading: true }).isErr()) {
    return ok(fallback_insertion(md_text, md_text.split("\n")));
  }

  return heading_insertion(md_text, start_line, relation);
}

/**
 * Whether there is an outline at `start_line` for an insert to hang off.
 *
 * Not the same question as "would an insert succeed", which is always yes: the
 * fallback writes a level-1 heading anywhere. This is what a code action asks
 * instead, because "Insert child item" offered on a file with no heading in it
 * is not describing anything the reader can see.
 */
export function hasOutlineAt(md_text: string, start_line: number): boolean {
  if (start_line < 1) return false;
  if (isInListItem(md_text, start_line)) return true;
  return select_section({ md_text, start_line, look_up_for_heading: true }).isOk();
}

/**
 * Writes a new node, returning the whole rewritten document.
 *
 * Equivalent to applying `markdownInsertEditsFor`, which is how it is
 * implemented. Prefer the edits where you can: they say what changed.
 */
export function markdownInsertFor(
  kind: NodeKind | "auto",
  options: InsertOptions,
  relation: InsertRelation,
): Result<string, string> {
  return markdownInsertEditsFor(kind, options, relation).map((insertion) =>
    apply_text_edits(options.md_text, insertion.edits),
  );
}
