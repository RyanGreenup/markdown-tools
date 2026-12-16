/**
 * Which parts of an MDX document are JavaScript.
 *
 * Three kinds of region are JavaScript and everything else is prose: `esm`
 * (import and export statements), `jsx` (an opening or closing tag, attributes
 * included) and `expression` (`{...}` with its braces).
 *
 * There are two ways to find them. A document the parser accepts is read off
 * its tree, which is exact. A document it refuses is scanned by eye instead:
 * the parser gives no tree at all for a syntax error, and a tag being typed is
 * a syntax error, which is exactly when completion inside it is wanted.
 */

import type { Nodes } from "mdast";
import { visit } from "unist-util-visit";
import { hasPosition } from "../markdown-heading.ts";
import { parseDocument } from "../parse/document.ts";
import type { Span } from "../workspace/text.ts";

export type RegionKind = "esm" | "jsx" | "expression";

export interface Region extends Span {
  kind: RegionKind;
}

export interface Regions {
  regions: Region[];
  /** True when read off the parser's tree; false when scanned from a refused document. */
  exact: boolean;
}

/** Regions of a document the parser accepted, read off its tree. */
function tree_regions(text: string, tree: Nodes): Region[] {
  const regions: Region[] = [];

  visit(tree, (node) => {
    if (!hasPosition(node)) return;
    const start = node.position.start.offset ?? 0;
    const end = node.position.end.offset ?? 0;
    // The MDX node types are not in mdast's own union.
    const type = node.type as string;

    if (type === "mdxjsEsm") {
      regions.push({ kind: "esm", start, end });
    } else if (type === "mdxFlowExpression" || type === "mdxTextExpression") {
      regions.push({ kind: "expression", start, end });
    } else if (type === "mdxJsxFlowElement" || type === "mdxJsxTextElement") {
      // The element's span is both of its tags and everything between them.
      // The tags are what is left once the children are taken out: the
      // parser records no position for either tag on its own.
      const children = ((node as { children?: Nodes[] }).children ?? []).filter(hasPosition);
      const first = children[0];
      const last = children.at(-1);
      if (first === undefined || last === undefined) {
        regions.push({ kind: "jsx", start, end });
      } else {
        regions.push({ kind: "jsx", start, end: first.position.start.offset ?? end });
        regions.push({ kind: "jsx", start: last.position.end.offset ?? start, end });
      }
    }
  });

  // The gap between a tag and the element's first or last child is blank
  // lines, which belong to neither. Trimming them keeps "is the cursor in
  // JavaScript" false on the empty line after a tag.
  return regions
    .map((region) => {
      const source = text.slice(region.start, region.end);
      const start = region.start + source.length - source.trimStart().length;
      return { ...region, start, end: region.start + source.trimEnd().length };
    })
    .filter((region) => region.end > region.start)
    .sort((a, b) => a.start - b.start);
}

/** The offset just past the string opened by the quote at `at`, or `limit` when it never closes. */
function after_string(text: string, at: number, limit: number): number {
  const quote = text.charAt(at);
  for (let index = at + 1; index < limit; index++) {
    const character = text.charAt(index);
    if (character === "\\") index++;
    else if (character === quote) return index + 1;
    // Only a template literal may run over a line.
    else if (character === "\n" && quote !== "`") return index;
  }
  return limit;
}

/**
 * The offset just past the `}` matching the `{` at `open`, or `limit` when it
 * never closes.
 */
function after_braces(text: string, open: number, limit: number): number {
  let depth = 0;
  for (let index = open; index < limit; index++) {
    const character = text.charAt(index);
    if (character === '"' || character === "'" || character === "`") {
      index = after_string(text, index, limit) - 1;
    } else if (character === "{") depth++;
    else if (character === "}" && --depth === 0) return index + 1;
  }
  return limit;
}

/** The offset just past the `>` closing the tag opened at `open`, or `limit` when it never closes. */
function after_tag(text: string, open: number, limit: number): number {
  for (let index = open + 1; index < limit; index++) {
    const character = text.charAt(index);
    if (character === '"' || character === "'") index = after_string(text, index, limit) - 1;
    else if (character === "{") index = after_braces(text, index, limit) - 1;
    else if (character === ">") return index + 1;
  }
  return limit;
}

const FENCE = /^ {0,3}(?:>\s*)*(`{3,}|~{3,})/;
const BLANK = /^\s*$/;
const ESM_START = /^(?:import|export)\b/;

/**
 * Regions of a document the parser refused, found by scanning.
 *
 * It follows the same rules MDX does, loosely: code is skipped, a line
 * starting `import` or `export` opens a statement that runs to the next blank
 * line, `<` before a name or `/` or `>` opens a tag, and `{` opens an
 * expression. What cannot be closed runs to the end of its paragraph, so one
 * unfinished tag does not swallow the rest of the document.
 */
function scanned_regions(text: string): Region[] {
  const regions: Region[] = [];
  const lines = text.split("\n");

  // The offset each line starts at, and whether the line is prose worth
  // scanning: front matter and fenced code are not.
  let offset = 0;
  let fence: string | undefined;
  let front_matter = lines[0]?.trimEnd() === "---";
  /** Stretches of prose, each a run of consecutive non-blank lines. */
  const paragraphs: Span[] = [];
  let open: Span | undefined;

  lines.forEach((line, index) => {
    const start = offset;
    offset += line.length + 1;

    let prose = true;
    if (front_matter) {
      prose = false;
      if (index > 0 && /^(?:---|\.\.\.)\s*$/.test(line)) front_matter = false;
    } else if (fence !== undefined) {
      prose = false;
      if (line.trimStart().replace(/^(?:>\s*)*/, "").startsWith(fence)) fence = undefined;
    } else {
      const opened = FENCE.exec(line);
      if (opened !== null) {
        prose = false;
        fence = opened[1];
      }
    }

    if (!prose || BLANK.test(line)) {
      open = undefined;
    } else if (open === undefined) {
      open = { start, end: start + line.length };
      paragraphs.push(open);
    } else {
      open.end = start + line.length;
    }
  });

  for (const paragraph of paragraphs) {
    const source = text.slice(paragraph.start, paragraph.end);
    if (ESM_START.test(source)) {
      regions.push({ kind: "esm", ...paragraph });
      continue;
    }

    for (let index = paragraph.start; index < paragraph.end; index++) {
      const character = text.charAt(index);
      const next = text.charAt(index + 1);

      if (character === "\\") {
        index++;
      } else if (character === "`") {
        // A code span: skip to the matching run of backticks, if there is one.
        let run = 1;
        while (text.charAt(index + run) === "`") run++;
        const close = text.indexOf("`".repeat(run), index + run);
        index = close === -1 || close >= paragraph.end ? index + run - 1 : close + run - 1;
      } else if (character === "<" && /[A-Za-z_$/>]/.test(next)) {
        // `<https://...>` is an autolink and `](<...>)` a link destination;
        // neither is a tag, though MDX itself would refuse the first.
        const autolink = /^<[a-z][a-z0-9+.-]*:/i.test(text.slice(index, index + 32));
        const destination = text.slice(Math.max(0, index - 2), index) === "](";
        const end = after_tag(text, index, paragraph.end);
        if (!autolink && !destination) regions.push({ kind: "jsx", start: index, end });
        index = end - 1;
      } else if (character === "{" && next !== "#") {
        // `{#id}` after a heading is its anchor, not an expression.
        const end = after_braces(text, index, paragraph.end);
        regions.push({ kind: "expression", start: index, end });
        index = end - 1;
      }
    }
  }

  return regions;
}

/** The JavaScript regions of `text`, in document order. */
export function regionsOf(text: string): Regions {
  const parsed = parseDocument(text, "mdx");
  return parsed.errors.length === 0
    ? { regions: tree_regions(text, parsed.tree), exact: true }
    : { regions: scanned_regions(text), exact: false };
}
