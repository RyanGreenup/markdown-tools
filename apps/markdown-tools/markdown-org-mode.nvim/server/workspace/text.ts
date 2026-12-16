/**
 * Offsets and positions in a document.
 *
 * The parser speaks in offsets and the protocol in line and character, both
 * counted in UTF-16 code units, so the two convert without looking at the
 * characters: only where each line starts is needed.
 */

import type { Position, Range } from "vscode-languageserver-protocol";

/** A stretch of a document, as offsets: `start` inclusive, `end` exclusive. */
export interface Span {
  start: number;
  end: number;
}

/** The offset each line starts at. Always has an entry for line 0. */
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) {
    starts.push(at + 1);
  }
  return starts;
}

/** The position of `offset`, given where the lines start. */
export function positionAt(line_starts: readonly number[], offset: number): Position {
  // The last line starting at or before the offset, by bisection: this runs
  // for every link of every document in the workspace.
  let low = 0;
  let high = line_starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((line_starts[middle] ?? 0) <= offset) low = middle;
    else high = middle - 1;
  }
  return { line: low, character: offset - (line_starts[low] ?? 0) };
}

/** The offset of `position`. A line past the end answers the end of the last line known. */
export function offsetAt(line_starts: readonly number[], position: Position): number {
  const line = Math.min(position.line, line_starts.length - 1);
  return (line_starts[line] ?? 0) + position.character;
}

export function rangeOf(line_starts: readonly number[], span: Span): Range {
  return { start: positionAt(line_starts, span.start), end: positionAt(line_starts, span.end) };
}

/** Whether `offset` falls inside `span`, its end included so a cursor just after still counts. */
export function touches(span: Span, offset: number): boolean {
  return span.start <= offset && offset <= span.end;
}
