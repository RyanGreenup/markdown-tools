// Choosing what a bare "promote" means at a given line.
//
// Headings and list items are both org-mode outlines, so one key should move
// whichever of them the cursor is in. That decision lives here rather than in
// the language server so it can be tested without a protocol connection, and so
// the two node-specific modules stay unaware of each other.

import { err, type Result } from "neverthrow";
import type { TextEdit } from "vscode-languageserver-protocol";
import { markdownHeadingShiftEdits, type ShiftDirection } from "./markdown-heading.ts";
import { isInListItem, markdownListShiftEdits } from "./markdown-list.ts";

export type NodeKind = "heading" | "list";

export interface ShiftContextOptions {
  /** The markdown text to act on */
  md_text: string;
  /** Line to act on. 1-indexed, matching mdast positions - the first line is 1, not 0 */
  start_line: number;
  /** Also move everything nested under the target */
  include_subchildren?: boolean;
  /**
   * Refuse a promote that would take a list item out of its enclosing list.
   * Defaults to true. Headings ignore it; only a list can leave a list.
   */
  keep_within_list?: boolean;
}

/**
 * What a shift at `start_line` would act on, or nothing if it would act on
 * nothing at all.
 *
 * The innermost node wins: a list item inside a section is a list item, because
 * the more specific reading is the one the cursor is actually pointing at. Only
 * outside any list does the heading interpretation apply, and there it walks up
 * - prose belongs to the section above it, and that is the section the user
 * means when there is no closer outline to move.
 */
export function resolveNodeKind(md_text: string, start_line: number): NodeKind | undefined {
  if (isInListItem(md_text, start_line)) return "list";
  return markdownHeadingShiftEdits(
    { md_text, start_line, look_up_for_heading: true, include_subchildren: false },
    // Direction is irrelevant to whether a heading was found, but a promote at
    // level 1 fails the bounds check, which would read as "no heading here".
    "demote",
  ).isOk()
    ? "heading"
    : undefined;
}

/**
 * The edits for a shift that picks its own target.
 *
 * A refusal from the node-specific module is passed through unchanged: "already
 * level 1" and "already at the outermost level" both explain themselves better
 * than anything this layer could say about them.
 */
export function markdownShiftEdits(
  options: ShiftContextOptions,
  direction: ShiftDirection,
): Result<TextEdit[], string> {
  const { md_text, start_line, include_subchildren = false, keep_within_list } = options;

  if (isInListItem(md_text, start_line)) {
    return markdownListShiftEdits(
      { md_text, start_line, include_subchildren, keep_within_list },
      direction,
    );
  }

  return markdownHeadingShiftEdits(
    { md_text, start_line, look_up_for_heading: true, include_subchildren },
    direction,
  );
}

/** Shifts whatever is at `start_line` one level deeper. See `markdownShiftEdits`. */
export function markdownDemoteEdits(options: ShiftContextOptions): Result<TextEdit[], string> {
  return markdownShiftEdits(options, "demote");
}

/** Shifts whatever is at `start_line` one level shallower. See `markdownShiftEdits`. */
export function markdownPromoteEdits(options: ShiftContextOptions): Result<TextEdit[], string> {
  return markdownShiftEdits(options, "promote");
}

/**
 * The edits for a shift restricted to one node kind.
 *
 * The explicit commands use this so `org.list.demote` on a line with no list
 * says so, rather than quietly demoting the heading above it.
 */
export function markdownShiftEditsFor(
  kind: NodeKind | "auto",
  options: ShiftContextOptions,
  direction: ShiftDirection,
): Result<TextEdit[], string> {
  const { md_text, start_line, include_subchildren = false, keep_within_list } = options;

  switch (kind) {
    case "auto":
      return markdownShiftEdits(options, direction);
    case "list":
      return markdownListShiftEdits(
        { md_text, start_line, include_subchildren, keep_within_list },
        direction,
      );
    case "heading":
      return markdownHeadingShiftEdits(
        { md_text, start_line, look_up_for_heading: true, include_subchildren },
        direction,
      );
    default:
      return err(`Unknown node kind "${String(kind)}"`);
  }
}
