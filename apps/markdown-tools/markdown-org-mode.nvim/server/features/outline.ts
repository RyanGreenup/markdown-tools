/** The shape of a document: its outline, its folds, and headings across the workspace. */

import type {
  DocumentSymbol,
  FoldingRange,
  SymbolInformation,
} from "vscode-languageserver-protocol";
import { pathToUri } from "../workspace/paths.ts";
import { positionAt, rangeOf } from "../workspace/text.ts";
import type { Workspace } from "../workspace/workspace.ts";

/** `SymbolKind.String`: the kind other Markdown servers give a heading, so outline plugins show the same icon. */
const HEADING_KIND = 15;

/** Headings, nested by depth, each spanning its whole section. */
export function documentSymbols(workspace: Workspace, path: string): DocumentSymbol[] {
  const info = workspace.document(path);
  if (info === undefined) return [];

  const top: DocumentSymbol[] = [];
  /** The chain of open sections, shallowest first, with each one's depth. */
  const open: { depth: number; symbol: DocumentSymbol }[] = [];

  for (const heading of info.headings) {
    const symbol: DocumentSymbol = {
      // A heading with no words still needs a name: the protocol forbids an empty one.
      name: heading.text === "" ? "#".repeat(heading.depth) : heading.text,
      kind: HEADING_KIND,
      range: rangeOf(info.line_starts, { start: heading.span.start, end: heading.section_end }),
      selectionRange: rangeOf(info.line_starts, heading.span),
      children: [],
    };

    while (open.length > 0 && (open.at(-1)?.depth ?? 0) >= heading.depth) open.pop();
    const parent = open.at(-1)?.symbol;
    if (parent === undefined) top.push(symbol);
    else parent.children?.push(symbol);
    open.push({ depth: heading.depth, symbol });
  }
  return top;
}

/** Headings anywhere in the workspace whose words contain `query`, case ignored. */
export function workspaceSymbols(workspace: Workspace, query: string): SymbolInformation[] {
  const wanted = query.toLowerCase();
  const found: SymbolInformation[] = [];

  for (const [path, info] of workspace.allDocuments()) {
    for (const heading of info.headings) {
      if (!heading.text.toLowerCase().includes(wanted)) continue;
      found.push({
        name: heading.text,
        kind: HEADING_KIND,
        location: { uri: pathToUri(path), range: rangeOf(info.line_starts, heading.span) },
      });
      if (found.length >= 1000) return found;
    }
  }
  return found;
}

export function foldingRanges(workspace: Workspace, path: string): FoldingRange[] {
  const info = workspace.document(path);
  if (info === undefined) return [];

  const ranges: FoldingRange[] = [];
  /** A fold from the line of `start` to the last line with text before `end`. */
  const add = (start: number, end: number, kind?: string) => {
    const startLine = positionAt(info.line_starts, start).line;
    const trimmed = info.text.slice(start, end).trimEnd().length;
    const endLine = positionAt(info.line_starts, start + trimmed).line;
    if (endLine > startLine) ranges.push(kind === undefined ? { startLine, endLine } : { startLine, endLine, kind });
  };

  for (const heading of info.headings) add(heading.span.start, heading.section_end);
  for (const fold of info.folds) add(fold.span.start, fold.span.end, "region");
  return ranges;
}
