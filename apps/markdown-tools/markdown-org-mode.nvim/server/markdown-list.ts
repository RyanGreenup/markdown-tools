// Promoting and demoting list items.
//
// A list item's level is its indentation, and one level is worth however many
// columns the item above it uses. No width is hardcoded: every target column is
// read off a real node's `position`, so the document's own conventions decide.
//
// Re-serializing the tree was rejected because mdast-util-to-markdown rewrites
// what it touches (`+` to `-`, `_em_` to `*em*`, `[[Wikilink]]` escaped), so
// this module only ever edits leading whitespace, never a line's content.

import { parseTree } from "./parse/document.ts";
import type { List, ListItem } from "mdast";
import { err, ok, Result } from "neverthrow";
import type { TextEdit } from "vscode-languageserver-protocol";
import {
  hasPosition,
  type ShiftDirection,
  type WithPosition,
} from "./markdown-heading.ts";
import { apply_text_edits } from "./markdown-edits.ts";

export interface ListShiftOptions {
  /** The markdown text to act on */
  md_text: string;
  /** Line to act on. 1-indexed, matching mdast positions - the first line is 1, not 0 */
  start_line: number;
  /** Also move the lists nested under the target item, rather than sliding past them */
  include_subchildren?: boolean;
  /**
   * Refuse a promote that would leave the enclosing list rather than move up in
   * it. Defaults to true. A promote only makes the item a sibling if the two
   * markers match; a bullet lifted out of `1. foo` starts a new list instead,
   * and no demote puts it back.
   */
  keep_within_list?: boolean;
}

/**
 * A located item plus the two ancestors a shift needs: `parent_list` holds the
 * previous sibling a demote nests under, `grandparent_item` is the item a
 * promote lands beside, and its absence means "already outermost".
 */
export interface ItemContext {
  item: WithPosition<ListItem>;
  parent_list: WithPosition<List>;
  grandparent_item: WithPosition<ListItem> | undefined;
}

/** A bullet or ordered marker, plus the gap after it - both decide the content column. */
const MARKER_PATTERN = /^([-*+]|\d{1,9}[.)])([ \t]*)/;

/** Leading whitespace, for deciding how much of it an outdent may take. */
const INDENT_PATTERN = /^[ \t]*/;

/**
 * The innermost list item spanning `start_line`, with its ancestors.
 *
 * Hand-rolled rather than `unist-util-visit` because the ancestors are the
 * point: `visit` reports only the immediate parent, and a promote needs the
 * grandparent. Items are collected outermost-first, so the last is innermost.
 *
 * @returns The item and its ancestors, or why none was selected: line below 1,
 * an unparseable document, or no list item on that line.
 */
export function select_list_item(
  md_text: string,
  start_line: number,
): Result<ItemContext, string> {
  if (start_line < 1) {
    return err(
      "Line number must be >= 1, note the first line is 1, not 0 as the AST uses a 1-index",
    );
  }

  const ast = parseTree(md_text);
  if (ast.type !== "root") {
    return err(`Expected the parsed document to be a root node, got "${ast.type}"`);
  }

  const found: ItemContext[] = [];
  const walk = (current: unknown, owner: WithPosition<ListItem> | undefined): void => {
    if (typeof current !== "object" || current === null) return;
    const candidate = current as { type?: string; children?: unknown[] };

    if (candidate.type === "list") {
      const list = current as List;
      if (!hasPosition(list)) return;
      for (const item of list.children) {
        if (!hasPosition(item)) continue;
        if (item.position.start.line <= start_line && start_line <= item.position.end.line) {
          found.push({ item, parent_list: list, grandparent_item: owner });
        }
        for (const child of item.children) walk(child, item);
      }
      return;
    }

    for (const child of candidate.children ?? []) walk(child, owner);
  };
  walk(ast, undefined);

  const context = found.at(-1);
  if (context === undefined) return err(`Line ${start_line} is not in a list item`);
  return ok(context);
}

/**
 * An item's marker, measured and identified from the source line.
 *
 * `width` counts the marker and its gap, so it is the column an item nested
 * under this one must start at. `style` decides list membership: CommonMark
 * starts a new list when the bullet or the ordered delimiter changes, so `-`
 * and `*` differ, as do `1.` and `1)`, while `2.` and `10.` do not. Read from
 * the text rather than `children[0].position`, because a GFM task item parses
 * its checkbox as content and would report column 7.
 */
export function marker_at(lines: string[], item: WithPosition<ListItem>) {
  const text = lines[item.position.start.line - 1] ?? "";
  const match = MARKER_PATTERN.exec(text.slice(item.position.start.column - 1));
  if (match?.[1] === undefined || match[2] === undefined) return undefined;

  // An empty item has no gap to measure, and a gap of five or more starts
  // indented code rather than widening the marker. Both put content one past.
  const gap = match[2].length === 0 || match[2].length > 4 ? 1 : match[2].length;
  // The digits of an ordered marker vary from item to item; the delimiter after
  // them does not, and it is always exactly one character.
  const style = match[1].replace(/^\d+/, "");
  return { width: match[1].length + gap, style, digits: match[1].slice(0, -style.length) };
}

/**
 * The column a demoted item moves to: its previous sibling's content column,
 * except that an existing nested list under that sibling wins over anything
 * computed. The document has already declared what one level is worth there.
 *
 * @returns The column and whether it joins an existing sublist, or an error
 * when the item is first in its list or its sibling has no marker.
 */
function demote_target(
  context: ItemContext,
  lines: string[],
): Result<{ column: number; joins_existing: boolean }, string> {
  const index = context.parent_list.children.indexOf(context.item);
  const previous = index > 0 ? context.parent_list.children[index - 1] : undefined;
  if (previous === undefined || !hasPosition(previous)) {
    return err("Cannot demote: this is the first item in its list");
  }

  const nested = previous.children.findLast((child) => child.type === "list");
  if (nested !== undefined && hasPosition(nested)) {
    return ok({ column: nested.position.start.column - 1, joins_existing: true });
  }

  const marker = marker_at(lines, previous);
  if (marker === undefined) {
    return err(`No list marker found on line ${previous.position.start.line}`);
  }
  return ok({ column: previous.position.start.column - 1 + marker.width, joins_existing: false });
}

/**
 * The column a promoted item moves to: that of the item it becomes a sibling
 * of. Landing there is not enough to join that list, the marker has to match
 * too, which is what `keep_within_list` checks.
 *
 * @returns The column, or an error when the item is already outermost or the
 * move would start a new list instead of joining the enclosing one.
 */
function promote_target(
  context: ItemContext,
  lines: string[],
  keep_within_list: boolean,
): Result<number, string> {
  const destination = context.grandparent_item;
  if (destination === undefined) {
    return err("Cannot promote: this item is already at the outermost level");
  }

  const column = destination.position.start.column - 1;
  if (!keep_within_list) return ok(column);

  const item = marker_at(lines, context.item);
  if (item === undefined) {
    return err(`No list marker found on line ${context.item.position.start.line}`);
  }
  const target = marker_at(lines, destination);
  if (target === undefined) {
    return err(`No list marker found on line ${destination.position.start.line}`);
  }
  if (item.style === target.style) return ok(column);
  return err(
    `Cannot promote: this would leave the list rather than move up in it. ` +
      `A "${item.digits}${item.style}" item does not join a "${target.digits}${target.style}" ` +
      `list, so it would start a new one, and no demote would put it back.`,
  );
}

/**
 * The 0-indexed lines a shift should move. An item's `position` covers its
 * nested lists too, so excluding those spans is the whole difference between
 * moving a subtree and moving one item.
 */
function shift_lines(context: ItemContext, include_subchildren: boolean): number[] {
  const excluded = new Set<number>();
  if (!include_subchildren) {
    for (const child of context.item.children) {
      if (child.type !== "list" || !hasPosition(child)) continue;
      for (let line = child.position.start.line; line <= child.position.end.line; line++) {
        excluded.add(line);
      }
    }
  }

  const lines: number[] = [];
  for (let line = context.item.position.start.line; line <= context.item.position.end.line; line++) {
    if (!excluded.has(line)) lines.push(line - 1);
  }
  return lines;
}

/**
 * One edit per line, touching only the indentation. An outdent takes whatever
 * leading whitespace is there and no more: a lazy continuation line has none to
 * give up, and eating the character anyway would delete a word's first letter.
 */
function indent_edits(lines: string[], targets: number[], delta: number): TextEdit[] {
  if (delta === 0) return [];

  return targets.flatMap((line) => {
    const text = lines[line] ?? "";
    // Blank lines inside a loose item stay blank rather than gaining whitespace.
    if (text.trim() === "") return [];

    if (delta > 0) {
      const at = { line, character: 0 };
      return [{ range: { start: at, end: at }, newText: " ".repeat(delta) }];
    }

    const drop = Math.min(-delta, (INDENT_PATTERN.exec(text)?.[0] ?? "").length);
    if (drop === 0) return [];
    return [
      { range: { start: { line, character: 0 }, end: { line, character: drop } }, newText: "" },
    ];
  });
}

/**
 * The edit renumbering a demoted ordered item to 1, when it needs one.
 *
 * An ordered item may only interrupt a paragraph if its number is 1, and a
 * demote starting a new sublist does exactly that: `2.` indented under `1. one`
 * is not a sublist, it is a third line of the paragraph. This is the only
 * content the module rewrites, because the alternative is output that does not
 * mean what it looks like. The edit spans the indentation too, so it replaces
 * rather than collides with this line's indent edit.
 */
function renumber_edit(
  context: ItemContext,
  lines: string[],
  target_column: number,
): TextEdit | undefined {
  const marker = marker_at(lines, context.item);
  // Bullets have no digits, and an item already numbered 1 is already legal.
  if (marker === undefined || marker.digits === "" || marker.digits === "1") return undefined;

  const character = context.item.position.start.column - 1 + marker.digits.length;
  return {
    range: {
      start: { line: context.item.position.start.line - 1, character: 0 },
      end: { line: context.item.position.start.line - 1, character },
    },
    newText: " ".repeat(target_column) + "1",
  };
}

/**
 * The edits moving the list item owning `start_line` one level in `direction`.
 * Only leading whitespace is touched (bar the renumber above), so every other
 * byte of the document keeps its exact value.
 *
 * @returns The text edits to apply, or the reason the shift was refused.
 */
export function markdownListShiftEdits(
  options: ListShiftOptions,
  direction: ShiftDirection,
): Result<TextEdit[], string> {
  const lines = options.md_text.split("\n");

  return select_list_item(options.md_text, options.start_line).andThen((context) => {
    const current = context.item.position.start.column - 1;
    const targets = shift_lines(context, options.include_subchildren ?? false);

    if (direction === "promote") {
      return promote_target(context, lines, options.keep_within_list ?? true).map((column) =>
        indent_edits(lines, targets, column - current),
      );
    }

    return demote_target(context, lines).map(({ column, joins_existing }) => {
      const edits = indent_edits(lines, targets, column - current);
      const renumber = joins_existing ? undefined : renumber_edit(context, lines, column);
      if (renumber === undefined) return edits;

      // The renumber edit covers the marker line's indentation, so it takes
      // that line's place. Two edits both starting at character 0 would be an
      // overlap the client is entitled to reject.
      const marker_line = context.item.position.start.line - 1;
      return [...edits.filter((edit) => edit.range.start.line !== marker_line), renumber];
    });
  });
}

/** Whether `start_line` falls inside a list item. Asked by ./markdown-shift.ts. */
export function isInListItem(md_text: string, start_line: number): boolean {
  return select_list_item(md_text, start_line).isOk();
}

/** The whole document with the shift applied, built by applying the edits. */
export function markdownListShift(
  options: ListShiftOptions,
  direction: ShiftDirection,
): Result<string, string> {
  return markdownListShiftEdits(options, direction).map((edits) =>
    apply_text_edits(options.md_text, edits),
  );
}

export const markdownListDemoteEdits = (o: ListShiftOptions) => markdownListShiftEdits(o, "demote");
export const markdownListPromoteEdits = (o: ListShiftOptions) =>
  markdownListShiftEdits(o, "promote");
export const markdownListDemote = (o: ListShiftOptions) => markdownListShift(o, "demote");
export const markdownListPromote = (o: ListShiftOptions) => markdownListShift(o, "promote");
