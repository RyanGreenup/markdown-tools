/**
 * What one document contributes to the workspace: its headings, the links it
 * makes, and the labels it defines.
 *
 * Everything here is read off one parse and kept as offsets into the text, so
 * a feature that needs "the link under the cursor" or "every link to this
 * file" never parses again.
 */

import type { Nodes } from "mdast";
import { visit } from "unist-util-visit";
import { hasPosition } from "../markdown-heading.ts";
import { type Language, type ParseError, parseDocument } from "../parse/document.ts";
import { createSlugger } from "./slug.ts";
import { lineStarts, type Span } from "./text.ts";

/**
 * How a link is spelled, which decides how its destination is read and how it
 * is rewritten.
 *
 * - `inline`, `image`: `[text](dest)` and `![alt](dest)`
 * - `definition`: the `dest` of `[label]: dest`, which every `[text][label]`
 *   shares
 * - `autolink`: `<dest>`
 * - `bare`: a url written with no markup at all
 * - `wiki`: `[[dest]]` or `[[dest|text]]`
 * - `attribute`: `href="dest"` or `src="dest"` on a JSX or HTML element
 * - `import`: the specifier of an MDX `import` or `export ... from`
 */
export type LinkKind =
  | "inline"
  | "image"
  | "definition"
  | "autolink"
  | "bare"
  | "wiki"
  | "attribute"
  | "import";

export interface LinkInfo {
  kind: LinkKind;
  /** The destination exactly as written, escapes and all. */
  destination: string;
  /** The whole link. */
  span: Span;
  /** The destination alone: what a rename rewrites and a completion replaces. */
  dest: Span;
}

export interface HeadingInfo {
  /** The heading's words, with markup removed. */
  text: string;
  /** Its anchor: an explicit `{#id}` if it has one, else derived from the text. */
  slug: string;
  depth: number;
  /** The heading line itself. */
  span: Span;
  /** The heading's words within the line, for a rename to replace. */
  text_span: Span;
  /** Where its section ends: the start of the next heading no deeper than it. */
  section_end: number;
}

/** A `[label]: dest` or `[^label]: text` line. */
export interface LabelDefinition {
  /** Normalised, as the parser matches it. */
  identifier: string;
  span: Span;
  /** The label between the brackets, without `^`. */
  label_span: Span;
}

/** A `[text][label]`, `[label]` or `[^label]` use. */
export interface LabelReference {
  identifier: string;
  span: Span;
  label_span: Span;
}

/** A block that folds: a fenced code block or a JSX element spanning lines. */
export interface FoldInfo {
  span: Span;
  kind: "code" | "jsx";
}

export interface DocumentInfo {
  language: Language;
  text: string;
  line_starts: number[];
  headings: HeadingInfo[];
  links: LinkInfo[];
  definitions: LabelDefinition[];
  references: LabelReference[];
  footnote_definitions: LabelDefinition[];
  footnote_references: LabelReference[];
  folds: FoldInfo[];
  /** What the MDX parser refused, if anything. */
  errors: ParseError[];
}

/** Attributes whose value is a destination, on JSX and HTML elements alike. */
const DESTINATION_ATTRIBUTE = /\b(?:href|src|poster)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** A relative module specifier in an import or re-export. */
const IMPORT_SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*)(["'])(\.{1,2}\/[^"'\n]*)\1/g;

/** The words of a node, as a reader sees them. */
function text_of(node: Nodes): string {
  if ("value" in node && typeof node.value === "string") {
    return node.type === "html" ? "" : node.value;
  }
  if (node.type === "image") return node.alt ?? "";
  if ("children" in node) return (node.children as Nodes[]).map(text_of).join("");
  return "";
}

/**
 * Where the destination sits between the parentheses that end at `close`.
 *
 * `open` is the offset just after `(`. The destination is either everything
 * inside `<...>`, or everything up to the first whitespace, which is where an
 * optional title begins.
 */
function destination_span(text: string, open: number, close: number): Span {
  let start = open;
  while (start < close && /\s/.test(text.charAt(start))) start++;

  if (text.charAt(start) === "<") {
    const end = text.indexOf(">", start);
    return { start: start + 1, end: end === -1 || end > close ? close : end };
  }

  let end = start;
  while (end < close && !/\s/.test(text.charAt(end))) end++;
  return { start, end };
}

/**
 * The offset just past the `]` that closes the bracket opened at `open`.
 *
 * Counts nested brackets and skips escaped ones, since link text can hold
 * both.
 */
function after_brackets(text: string, open: number, limit: number): number {
  let depth = 0;
  for (let at = open; at < limit; at++) {
    const character = text.charAt(at);
    if (character === "\\") at++;
    else if (character === "[") depth++;
    else if (character === "]" && --depth === 0) return at + 1;
  }
  return limit;
}

/** Read `text` once and note everything the workspace wants from it. */
export function extractDocument(text: string, language: Language): DocumentInfo {
  const { tree, errors } = parseDocument(text, language);
  const slug = createSlugger();

  const info: DocumentInfo = {
    language,
    text,
    line_starts: lineStarts(text),
    headings: [],
    links: [],
    definitions: [],
    references: [],
    footnote_definitions: [],
    footnote_references: [],
    folds: [],
    errors,
  };

  /** Destinations written as attribute values anywhere in `[start, end)`. */
  const attributes_in = (start: number, end: number) => {
    const source = text.slice(start, end);
    for (const match of source.matchAll(DESTINATION_ATTRIBUTE)) {
      const value = match[1] ?? match[2] ?? "";
      // The value starts one past its opening quote, which is where the match
      // ends less the value and its closing quote.
      const dest_start = start + match.index + match[0].length - value.length - 1;
      info.links.push({
        kind: "attribute",
        destination: value,
        span: { start: start + match.index, end: start + match.index + match[0].length },
        dest: { start: dest_start, end: dest_start + value.length },
      });
    }
  };

  /** A label written as `[label]` or `[^label]` starting at `open`. */
  const label_at = (open: number, limit: number, caret: boolean): Span => {
    const start = open + (caret ? 2 : 1);
    return { start, end: Math.max(start, after_brackets(text, open, limit) - 1) };
  };

  visit(tree, (node) => {
    if (!hasPosition(node)) return;
    const start = node.position.start.offset ?? 0;
    const end = node.position.end.offset ?? 0;
    const span = { start, end };

    switch (node.type) {
      case "heading": {
        const first = node.children[0];
        const last = node.children.at(-1);
        const words = text_of(node);
        const id = (node.data as { hProperties?: { id?: unknown } } | undefined)?.hProperties?.id;
        // The slugger is asked even when an explicit id wins, so the headings
        // after this one are numbered as a renderer would number them.
        const derived = slug(words);
        info.headings.push({
          text: words,
          slug: typeof id === "string" && id !== "" ? id : derived,
          depth: node.depth,
          span,
          text_span:
            first !== undefined && last !== undefined && hasPosition(first) && hasPosition(last)
              ? { start: first.position.start.offset ?? start, end: last.position.end.offset ?? end }
              : { start: end, end },
          section_end: text.length,
        });
        return;
      }

      case "link": {
        const source = text.slice(start, end);
        if (source.startsWith("[[")) {
          const bar = source.indexOf("|");
          const target_end = bar === -1 ? end - 2 : start + bar;
          info.links.push({
            kind: "wiki",
            destination: text.slice(start + 2, target_end),
            span,
            dest: { start: start + 2, end: target_end },
          });
        } else if (source.startsWith("<")) {
          info.links.push({
            kind: "autolink",
            destination: source.slice(1, -1),
            span,
            dest: { start: start + 1, end: end - 1 },
          });
        } else if (source.startsWith("[")) {
          const open = after_brackets(text, start, end);
          const dest = destination_span(text, open + 1, end - 1);
          info.links.push({
            kind: "inline",
            destination: text.slice(dest.start, dest.end),
            span,
            dest,
          });
        } else {
          info.links.push({ kind: "bare", destination: source, span, dest: span });
        }
        return;
      }

      case "image": {
        const open = after_brackets(text, start + 1, end);
        const dest = destination_span(text, open + 1, end - 1);
        info.links.push({ kind: "image", destination: text.slice(dest.start, dest.end), span, dest });
        return;
      }

      case "definition": {
        const colon = after_brackets(text, start, end);
        // One past the `:`, which always follows the label's closing bracket.
        const dest = destination_span(text, colon + 1, end);
        info.links.push({
          kind: "definition",
          destination: text.slice(dest.start, dest.end),
          span,
          dest,
        });
        info.definitions.push({
          identifier: node.identifier,
          span,
          label_span: label_at(start, end, false),
        });
        return;
      }

      case "linkReference": {
        // `[text][label]` carries its label in the second pair of brackets;
        // `[label][]` and `[label]` carry it in the first.
        const first_close = after_brackets(text, start, end);
        const label_open =
          node.referenceType === "full" && text.charAt(first_close) === "[" ? first_close : start;
        info.references.push({
          identifier: node.identifier,
          span,
          label_span: label_at(label_open, end, false),
        });
        return;
      }

      case "footnoteDefinition":
        info.footnote_definitions.push({
          identifier: node.identifier,
          span,
          label_span: label_at(start, end, true),
        });
        return;

      case "footnoteReference":
        info.footnote_references.push({
          identifier: node.identifier,
          span,
          label_span: label_at(start, end, true),
        });
        return;

      case "html":
        attributes_in(start, end);
        return;

      case "code":
        if (node.position.end.line > node.position.start.line) info.folds.push({ span, kind: "code" });
        return;

      default:
        break;
    }

    // The MDX node types are not in mdast's own union, hence the string
    // comparison on a widened type.
    const type = node.type as string;
    if (type === "mdxjsEsm") {
      const source = text.slice(start, end);
      for (const match of source.matchAll(IMPORT_SPECIFIER)) {
        const specifier = match[2] ?? "";
        const dest_start = start + match.index + match[0].length - specifier.length - 1;
        info.links.push({
          kind: "import",
          destination: specifier,
          span: { start: dest_start - 1, end: dest_start + specifier.length + 1 },
          dest: { start: dest_start, end: dest_start + specifier.length },
        });
      }
    } else if (type === "mdxJsxFlowElement" || type === "mdxJsxTextElement") {
      // Only the opening tag: the children are nodes of their own, and their
      // links are found when the walk reaches them.
      const children = (node as { children?: Nodes[] }).children ?? [];
      const first = children.find(hasPosition);
      attributes_in(start, first?.position.start.offset ?? end);
      if (node.position.end.line > node.position.start.line) info.folds.push({ span, kind: "jsx" });
    }
  });

  // A section runs to the next heading that is no deeper, so a `##` ends at the
  // next `##` or `#` and takes its `###` children with it.
  info.headings.forEach((heading, index) => {
    const next = info.headings.slice(index + 1).find((other) => other.depth <= heading.depth);
    if (next !== undefined) heading.section_end = next.span.start;
  });

  return info;
}
