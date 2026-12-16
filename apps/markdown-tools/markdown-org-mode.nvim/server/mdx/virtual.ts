/**
 * An MDX document as a TSX file the TypeScript server can read.
 *
 * The layout is chosen so that positions convert by arithmetic rather than
 * through a table. The source appears twice, each time with everything but
 * some of its JavaScript blanked to spaces:
 *
 *     <source, only import/export kept>      lines 0 .. n-1
 *     <header>                               lines n .. n+h-1
 *     <source, only tags/expressions kept>   lines n+h .. 2n+h-1
 *     <footer>
 *
 * Imports and exports stay at the top level, where a module needs them. Tags
 * and expressions sit inside the function the header opens, where JSX is
 * allowed. Because blanking keeps every newline and every column, a position
 * in an import is the same in both files, and a position in a tag differs only
 * by the constant number of lines above the second copy.
 */

import type { Position, Range } from "vscode-languageserver-protocol";
import { lineStarts, offsetAt, type Span } from "../workspace/text.ts";
import { type Region, regionsOf } from "./regions.ts";

/** What the virtual file is called: the document's own uri with this added. */
export const VIRTUAL_SUFFIX = ".tsx";

/** A component name: capitalised, as JSX tells components from elements. */
const COMPONENT_TAG = /^<([A-Z][A-Za-z0-9_$]*)/;

export interface VirtualDocument {
  /** The TSX text. */
  code: string;
  regions: Region[];
  /** Whether the regions were read off a parse, or scanned from a document the parser refused. */
  exact: boolean;
  /** The region `position` of the source is in or touching, if it is JavaScript. */
  regionAt(position: Position): Region | undefined;
  /** Where `position` of the source is in the TSX. Undefined in prose. */
  toVirtual(position: Position): Position | undefined;
  /** Where `position` of the TSX is in the source. Undefined in the header, footer or blanked text. */
  toSource(position: Position): Position | undefined;
  /** `range` of the TSX in the source, when both ends are in it. */
  rangeToSource(range: Range): Range | undefined;
  /** The source line a new import can be added on: the first after any front matter. */
  importLine: number;
}

/** `text` with everything outside `kept` turned to spaces, line breaks left alone. */
function blanked(text: string, kept: readonly Span[]): string {
  let out = "";
  let at = 0;
  for (const span of kept) {
    out += text.slice(at, span.start).replace(/[^\n]/g, " ");
    out += text.slice(span.start, span.end);
    at = span.end;
  }
  return out + text.slice(at).replace(/[^\n]/g, " ");
}

/** The line after the front matter `text` opens with, or 0 when it has none. */
function line_after_front_matter(text: string): number {
  const lines = text.split("\n");
  if (lines[0]?.trimEnd() !== "---") return 0;
  const close = lines.findIndex((line, index) => index > 0 && /^(?:---|\.\.\.)\s*$/.test(line));
  return close === -1 ? 0 : close + 1;
}

export function buildVirtual(text: string): VirtualDocument {
  const { regions, exact } = regionsOf(text);
  const line_starts = lineStarts(text);
  const line_count = line_starts.length;

  const esm = regions.filter((region) => region.kind === "esm");
  const body = regions.filter((region) => region.kind !== "esm");
  const module = blanked(text, esm);

  // A component used but never imported is one the site supplies through its
  // MDX provider. It is declared loosely here so it is not reported as an
  // unknown name; the alternative is an error on every provided component of
  // every page.
  const provided = new Set<string>();
  for (const region of body) {
    const name = COMPONENT_TAG.exec(text.slice(region.start, region.end))?.[1];
    if (name !== undefined && !new RegExp(`\\b${name.replace(/\$/g, "\\$")}\\b`).test(module)) {
      provided.add(name);
    }
  }

  const header =
    [
      // Makes the file a module even with no import of its own, so nothing
      // in it collides with another page's.
      "export {};",
      [...provided].map((name) => `declare const ${name}: any;`).join(" "),
      "function _MDXContent(props: any) { return <>",
    ].join("\n") + "\n";
  const header_lines = header.split("\n").length - 1;
  /** How many lines sit above the second copy of the source. */
  const shift = line_count + header_lines;

  const code = `${module}\n${header}${blanked(text, body)}\n</> }\n`;

  const regionAt = (position: Position): Region | undefined => {
    const offset = offsetAt(line_starts, position);
    // The end counts as inside: the cursor after the last character typed of
    // a tag is still in the tag.
    return regions.find((region) => region.start <= offset && offset <= region.end);
  };

  const toVirtual = (position: Position): Position | undefined => {
    const region = regionAt(position);
    if (region === undefined) return undefined;
    return region.kind === "esm"
      ? position
      : { line: position.line + shift, character: position.character };
  };

  const toSource = (position: Position): Position | undefined => {
    const in_body = position.line >= shift && position.line < shift + line_count;
    if (!in_body && position.line >= line_count) return undefined;

    const source = in_body
      ? { line: position.line - shift, character: position.character }
      : position;
    const region = regionAt(source);
    if (region === undefined) return undefined;
    // A position in the first copy is only real where an import is, and one
    // in the second only where a tag or expression is.
    return (region.kind === "esm") === !in_body ? source : undefined;
  };

  const rangeToSource = (range: Range): Range | undefined => {
    const start = toSource(range.start);
    const end = toSource(range.end);
    return start === undefined || end === undefined ? undefined : { start, end };
  };

  return {
    code,
    regions,
    exact,
    regionAt,
    toVirtual,
    toSource,
    rangeToSource,
    importLine: line_after_front_matter(text),
  };
}
