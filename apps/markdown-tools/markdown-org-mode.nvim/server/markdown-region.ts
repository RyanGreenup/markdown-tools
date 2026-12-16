// Reading and rewriting an editable region of a document.
//
// A region is a run of whole lines the client may pull into a scratch buffer
// and push back: the body of a fenced block or a `$$` math block, the children
// of a list item, the contents of a section, or the body of an admonition. What
// differs between them is only which lines they are and what prefixes those
// lines carry, so that is all this module computes; the write path is one
// replacement over those lines in every case. The text is edited, never
// re-serialized - see the header of ./markdown-list.ts for why.

import { parseTree } from "./parse/document.ts";
import { visit } from "unist-util-visit";
import type { Blockquote, FootnoteDefinition, Heading, RootContentMap } from "mdast";
import { err, ok, type Result } from "neverthrow";
import type { TextEdit } from "vscode-languageserver-protocol";
import { markdownCodeBlockGet, markdownCodeBlockSetEdits } from "./markdown-code-block.ts";
import {
  hasPosition,
  select_section,
  type WithPosition,
} from "./markdown-heading.ts";
import { marker_at, select_list_item } from "./markdown-list.ts";
import { apply_text_edits, indent_of, is_blank, line_range } from "./markdown-edits.ts";
import { isCalloutBlockquote } from "./markdown-admonition.ts";

export type RegionKind = "code" | "list" | "heading" | "admonition" | "math" | "footnote";

/**
 * A `$$ ... $$` block, taken off mdast's own content map.
 *
 * Named through the map rather than imported: the node comes from a parser
 * extension, so the interface lives in whichever package augments `mdast`, and
 * the obvious name for it collides with the global `Math` this module uses.
 */
type MathBlock = RootContentMap["math"];

/** A line that would close a `$$` block, wherever it appears in a body. */
const MATH_FENCE_PATTERN = /^[ \t]*\$\$/m;

/**
 * The indent a footnote body gets when the definition is empty and there is
 * nothing written to read one off. Four spaces, which every parser reads.
 * ./markdown-footnote.ts writes the same, for the same reason.
 */
const FOOTNOTE_BODY_INDENT = 4;

export interface RegionOptions {
  /** The markdown text to act on */
  md_text: string;
  /** Line to act on. 1-indexed, matching mdast positions - the first line is 1, not 0 */
  start_line: number;
  /** Which region to cut, or `"auto"` to let the cursor's surroundings decide */
  kind: RegionKind | "auto";
}

export interface SetRegionOptions extends RegionOptions {
  /**
   * The text to put in the region, without its indentation.
   *
   * Lines, not a document: the exact inverse of `Region.value`, so a trailing
   * newline means a trailing blank line and round-tripping leaves the document
   * byte for byte as it was. `""` empties the region.
   */
  new_text: string;
}

/** A located region. Line numbers are 0-indexed, as the LSP counts them. */
export interface Region {
  kind: RegionKind;
  /** The text between `start_line` and `end_line`, dedented and unquoted */
  value: string;
  /** How far the region is indented, in characters. Re-applied on write. */
  indent: number;
  /** How many `>` markers prefix the lines after the indent; nonzero only for admonitions */
  quote: number;
  /**
   * The language the region is written in, for a client picking a filetype: a
   * fenced block's info string, `"latex"` for a math block, null otherwise.
   */
  lang: string | null;
  /** First line of the region, and one past the last. Equal when it is empty. */
  start_line: number;
  end_line: number;
  /**
   * The line identifying the region's owner, for a later write: the opening
   * fence, the item's bullet, or the heading. A client holds this across an
   * edit session, so it names the owner rather than the region itself, whose
   * extent the edit changes.
   */
  anchor_line: number;
}

/** The geometry of a region, before its text is cut out. */
type Extent = Omit<Region, "value">;

/**
 * The children of the list item owning `start_line`: everything below the
 * item's own first block, which is the paragraph carrying the bullet's text.
 * An item with nothing under it yields an empty region just past its last line,
 * so writing to it inserts children rather than failing.
 */
function list_extent(md_text: string, start_line: number): Result<Extent, string> {
  const lines = md_text.split("\n");

  return select_list_item(md_text, start_line).andThen(({ item }) => {
    const marker = marker_at(lines, item);
    if (marker === undefined) {
      return err(`No list marker found on line ${item.position.start.line}`);
    }

    // `-` on a line of its own owns children and no text, so a first child that
    // is already a list is not the item's own content.
    const first_child = item.children[0];
    const own =
      first_child !== undefined && first_child.type !== "list" && hasPosition(first_child)
        ? first_child
        : undefined;

    // A 1-indexed inclusive end line is the 0-indexed line after it, so both of
    // these convert and shift in one step.
    const first = own !== undefined ? own.position.end.line : item.position.start.line;

    return ok({
      kind: "list" as const,
      start_line: first,
      end_line: Math.max(first, item.position.end.line),
      indent: item.position.start.column - 1 + marker.width,
      quote: 0,
      lang: null,
      anchor_line: item.position.start.line - 1,
    });
  });
}

/**
 * The contents of the section owning `start_line`, up to the next heading of
 * equal or shallower depth. The heading line itself stays out: it is what the
 * region hangs off, and rewriting it would let the region unlevel its anchor.
 */
function heading_extent(md_text: string, start_line: number): Result<Extent, string> {
  const lines = md_text.split("\n");

  return select_section({
    md_text,
    start_line,
    look_up_for_heading: true,
    include_subchildren: true,
  }).andThen(({ ast, section }) => {
    const target = section[0];
    if (target === undefined) return err(`No heading found at or above line ${start_line}`);

    const heads: WithPosition<Heading>[] = [];
    visit(ast, "heading", (node) => {
      if (hasPosition(node)) heads.push(node);
    });

    // A setext heading spans two lines, hence the comparison against its end.
    const next = heads.find(
      (h) => h.position.start.line > target.position.end.line && h.depth <= target.depth,
    );

    const start_line_0 = target.position.end.line;
    const end_line = next === undefined ? lines.length : next.position.start.line - 1;

    return ok({
      kind: "heading" as const,
      start_line: start_line_0,
      end_line: Math.max(start_line_0, end_line),
      indent: 0,
      quote: 0,
      lang: null,
      anchor_line: target.position.start.line - 1,
    });
  });
}

/**
 * The body of the admonition owning `start_line`: the quoted lines below the
 * callout marker, to the end of the blockquote.
 *
 * No parser reports the `[!NOTE]` marker as a node, so all of the geometry
 * comes off the blockquote itself: the nesting depth is how many `>` markers
 * prefix the lines however they were written, and the indent is the outermost
 * blockquote's column. Hand-rolled rather than `unist-util-visit` because the
 * ancestors are the point; outermost first, so the last match is innermost. The
 * marker line stays out for the same reason a heading line does, and it is one
 * line by definition, which is why the body starts at the blockquote's own
 * start line rather than at its first child.
 */
function admonition_extent(md_text: string, start_line: number): Result<Extent, string> {
  if (start_line < 1) {
    return err(
      "Line number must be >= 1, note the first line is 1, not 0 as the AST uses a 1-index",
    );
  }

  const ast = parseTree(md_text);
  if (ast.type !== "root") {
    return err(`Expected the parsed document to be a root node, got "${ast.type}"`);
  }

  const found: { node: WithPosition<Blockquote>; depth: number; column: number }[] = [];
  const walk = (current: unknown, depth: number, column: number): void => {
    if (typeof current !== "object" || current === null) return;
    const candidate = current as { type?: string; children?: unknown[] };

    let quoted = { depth, column };
    if (candidate.type === "blockquote") {
      const node = current as Blockquote;
      if (!hasPosition(node)) return;
      quoted = { depth: depth + 1, column: depth === 0 ? node.position.start.column : column };

      if (
        node.position.start.line <= start_line &&
        start_line <= node.position.end.line &&
        isCalloutBlockquote(node)
      ) {
        found.push({ node, ...quoted });
      }
    }

    for (const child of candidate.children ?? []) walk(child, quoted.depth, quoted.column);
  };
  walk(ast, 0, 1);

  const target = found.at(-1);
  if (target === undefined) return err(`Line ${start_line} is not in an admonition`);

  const start_line_0 = target.node.position.start.line;

  return ok({
    kind: "admonition" as const,
    start_line: start_line_0,
    end_line: Math.max(start_line_0, target.node.position.end.line),
    indent: target.column - 1,
    quote: target.depth,
    lang: null,
    anchor_line: target.node.position.start.line - 1,
  });
}

/**
 * The body of the display math block owning `start_line`: the lines between the
 * `$$` fences.
 *
 * Walked by hand rather than with `unist-util-visit` for the reason
 * `admonition_extent` is: a `math` node inside a blockquote reports a column
 * past the `> ` markers, and the region's prefix is a count of markers rather
 * than a column, which only the ancestors can say. Outermost first, so the last
 * match is the innermost block.
 *
 * The extent comes off `node.value`, not `position.end`, for the reason
 * `describe_block` in ./markdown-code-block.ts gives: an unclosed `$$` at the
 * end of a file reports an end line that moves with the trailing newline,
 * whereas the value is always exactly the body. Only `inlineMath` is left out,
 * `$x$` being part of a line rather than a run of them.
 */
function math_extent(md_text: string, start_line: number): Result<Extent, string> {
  if (start_line < 1) {
    return err(
      "Line number must be >= 1, note the first line is 1, not 0 as the AST uses a 1-index",
    );
  }

  const ast = parseTree(md_text);
  if (ast.type !== "root") {
    return err(`Expected the parsed document to be a root node, got "${ast.type}"`);
  }

  const found: { node: WithPosition<MathBlock>; depth: number; column: number }[] = [];
  const walk = (current: unknown, depth: number, column: number): void => {
    if (typeof current !== "object" || current === null) return;
    const candidate = current as { type?: string; children?: unknown[] };

    let quoted = { depth, column };
    if (candidate.type === "blockquote") {
      const node = current as Blockquote;
      if (!hasPosition(node)) return;
      quoted = { depth: depth + 1, column: depth === 0 ? node.position.start.column : column };
    }

    if (candidate.type === "math") {
      const node = current as MathBlock;
      if (
        hasPosition(node) &&
        node.position.start.line <= start_line &&
        start_line <= node.position.end.line
      ) {
        found.push({
          node,
          depth,
          column: depth === 0 ? node.position.start.column : column,
        });
      }
    }

    for (const child of candidate.children ?? []) walk(child, quoted.depth, quoted.column);
  };
  walk(ast, 0, 1);

  const target = found.at(-1);
  if (target === undefined) return err(`Line ${start_line} is not in a math block`);

  const open_line = target.node.position.start.line - 1;
  const start_line_0 = open_line + 1;
  const value = target.node.value;

  return ok({
    kind: "math" as const,
    start_line: start_line_0,
    end_line: start_line_0 + (value === "" ? 0 : value.split("\n").length),
    indent: target.column - 1,
    quote: target.depth,
    lang: "latex",
    anchor_line: open_line,
  });
}

/**
 * The body of the footnote definition owning `start_line`: the indented lines
 * below its `[^key]:` label.
 *
 * The label line stays out for the same reason a heading line does - it is what
 * the region hangs off, and rewriting it would let the region rename its own
 * anchor, orphaning every reference to it. That is also why this module is
 * happy to edit a definition at all: ./markdown-footnote.ts writes the label on
 * a line of its own, so the body is a run of whole lines at one indent, which
 * is the only shape `strip_prefix` can undo. A definition written the compact
 * way - `[^key]: content` - yields an empty region just past its label, and
 * writing to it moves the content down onto its own lines, which is the same
 * document said the way this server says it.
 *
 * Only definitions at the top level: one nested in a blockquote would need the
 * `>` counting `admonition_extent` does by hand, for a document nobody writes.
 */
function footnote_extent(md_text: string, start_line: number): Result<Extent, string> {
  if (start_line < 1) {
    return err(
      "Line number must be >= 1, note the first line is 1, not 0 as the AST uses a 1-index",
    );
  }

  const lines = md_text.split("\n");
  const ast = parseTree(md_text);
  if (ast.type !== "root") {
    return err(`Expected the parsed document to be a root node, got "${ast.type}"`);
  }

  const target = ast.children.find(
    (child): child is WithPosition<FootnoteDefinition> =>
      child.type === "footnoteDefinition" &&
      hasPosition(child) &&
      child.position.start.line <= start_line &&
      start_line <= child.position.end.line,
  );
  if (target === undefined) return err(`Line ${start_line} is not in a footnote definition`);

  const label_line = target.position.start.line - 1;
  const start_line_0 = label_line + 1;
  const end_line = Math.max(start_line_0, target.position.end.line);

  // Read off the document rather than assumed: a definition already in the file
  // may be indented two spaces or with a tab, and a write that re-indented it to
  // four would be an edit the author did not ask for. Only the default, for a
  // body that has no lines to read it from, is this module's own choice.
  const body = lines.slice(start_line_0, end_line).find((line) => !is_blank(line));
  const indent = body === undefined ? FOOTNOTE_BODY_INDENT : indent_of(body);

  return ok({
    kind: "footnote" as const,
    start_line: start_line_0,
    end_line,
    indent,
    quote: 0,
    lang: null,
    anchor_line: label_line,
  });
}

/**
 * The region of `kind` owning `start_line`.
 *
 * `"auto"` tries the kinds innermost first: a block inside a list item inside a
 * section is all three at once, and the smallest is the one the cursor is most
 * specifically in. A fence and a math block win outright and a section loses
 * outright, but a list item, an admonition and a footnote definition each nest
 * inside the others, so all three are resolved and the narrowest - the later
 * start, or the earlier end on a tie - wins. Nothing can be both a fence and a
 * math block, so the order of those two against each other says nothing.
 */
function select_extent(options: RegionOptions): Result<Extent, string> {
  const { md_text, start_line, kind } = options;

  if (kind === "code" || kind === "auto") {
    // Exact containment, not the nearest block above: for `auto` a line below a
    // block is not in it, and for `code` the client asked whether it is.
    const block = markdownCodeBlockGet({ md_text, start_line, look_up_for_block: false });
    if (block.isOk()) {
      const { body_start_line, body_end_line, indent, lang, open_line } = block.value;
      return ok({
        kind: "code",
        start_line: body_start_line,
        end_line: body_end_line,
        indent,
        quote: 0,
        lang,
        anchor_line: open_line,
      });
    }
    if (kind === "code") return err(block.error);
  }

  if (kind === "math" || kind === "auto") {
    const extent = math_extent(md_text, start_line);
    if (extent.isOk() || kind === "math") return extent;
  }

  if (kind === "list") return list_extent(md_text, start_line);
  if (kind === "admonition") return admonition_extent(md_text, start_line);
  if (kind === "footnote") return footnote_extent(md_text, start_line);

  if (kind === "auto") {
    const best = [
      list_extent(md_text, start_line),
      admonition_extent(md_text, start_line),
      footnote_extent(md_text, start_line),
    ]
      .flatMap((extent) => (extent.isOk() ? [extent.value] : []))
      .reduce<Extent | undefined>((best, extent) => {
        if (best === undefined) return extent;
        if (extent.start_line > best.start_line) return extent;
        if (extent.start_line === best.start_line && extent.end_line < best.end_line) return extent;
        return best;
      }, undefined);
    if (best !== undefined) return ok(best);
  }

  if (kind === "heading" || kind === "auto") {
    const extent = heading_extent(md_text, start_line);
    if (extent.isOk() || kind === "heading") return extent;
  }

  return err(
    `Line ${start_line} is not in a code block, a math block, a list item, an admonition, a footnote or a section`,
  );
}

/**
 * Removes a region's line prefix: up to `indent` columns of leading whitespace,
 * then `quote` blockquote markers. Each marker may take a space after it and
 * may be preceded by whitespace, so `> > x`, `>> x` and `>   > x` all strip to
 * `x` at a quote depth of two. The inverse of `pad_lines`.
 */
function strip_prefix(line: string, indent: number, quote: number): string {
  let taken = 0;
  while (taken < indent && (line[taken] === " " || line[taken] === "\t")) taken++;

  for (let level = 0; level < quote; level++) {
    while (line[taken] === " " || line[taken] === "\t") taken++;
    if (line[taken] !== ">") break;
    taken++;
    if (line[taken] === " ") taken++;
  }

  return line.slice(taken);
}

/**
 * `body` as whole lines carrying a region's prefix, each with its newline.
 *
 * A blank line drops the prefix's trailing space, which would be invisible and
 * something most linters strip anyway. It keeps the `>` markers though: a bare
 * blank line inside a blockquote ends it, and the rest of the body would fall
 * out of the admonition.
 */
function pad_lines(body: string, indent: number, quote: number): string {
  if (body === "") return "";
  const pad = `${" ".repeat(indent)}${"> ".repeat(quote)}`;
  const blank = pad.trimEnd();
  return body
    .split("\n")
    .map((line) => (line === "" ? `${blank}\n` : `${pad}${line}\n`))
    .join("");
}

/**
 * The region owning `start_line`, for callers that only want to read it.
 *
 * Errors with a message naming the line when no region of the asked-for kind
 * contains it.
 */
export function markdownRegionGet(options: RegionOptions): Result<Region, string> {
  const lines = options.md_text.split("\n");

  return select_extent(options).map((extent) => ({
    ...extent,
    value: lines
      .slice(extent.start_line, extent.end_line)
      .map((line) => strip_prefix(line, extent.indent, extent.quote))
      .join("\n"),
  }));
}

/**
 * Replaces the contents of the region owning `start_line` with
 * `new_text`, returning the minimal set of LSP edits.
 *
 * Nothing outside the region is touched: the fences, the `$$` delimiters and
 * any `$$tag` on them, the bullet and its text, the heading line and the
 * callout marker all survive a write. The code kind goes through
 * `markdownCodeBlockSetEdits` because a body containing a run of backticks
 * needs the fence to grow first. Errors as `markdownRegionGet` does, and for
 * the math kind on a body that would break out of its delimiters.
 */
export function markdownRegionSetEdits(options: SetRegionOptions): Result<TextEdit[], string> {
  const lines = options.md_text.split("\n");

  return select_extent(options).andThen((extent) => {
    if (extent.kind === "code") {
      return markdownCodeBlockSetEdits({
        md_text: options.md_text,
        start_line: options.start_line,
        look_up_for_block: false,
        new_text: options.new_text,
      });
    }

    // A fence can be grown until the body no longer closes it, and the code
    // path does exactly that, but `$$` has no length a client would recognise
    // beyond two: a wider one parses here and renders nowhere. Refuse instead,
    // which costs nothing, since a line of `$$` is not something LaTeX has any
    // use for inside display math.
    if (extent.kind === "math" && MATH_FENCE_PATTERN.test(options.new_text)) {
      return err('A math block cannot hold a line starting with "$$": it would close the block');
    }

    const new_body = pad_lines(options.new_text, extent.indent, extent.quote);
    // The region starts past the end of the file when its owner is the last
    // line and that line has no newline after it, so one has to be added before
    // the contents can start on their own line.
    const at_eof = extent.start_line > lines.length - 1;

    return ok([
      {
        range: line_range(lines, extent.start_line, extent.end_line),
        newText: at_eof && new_body !== "" ? `\n${new_body}` : new_body,
      },
    ]);
  });
}

/**
 * `markdownRegionSetEdits` applied, returning the whole rewritten document.
 * Prefer the edits where you can: they say what changed.
 */
export function markdownRegionSet(options: SetRegionOptions): Result<string, string> {
  return markdownRegionSetEdits(options).map((edits) => apply_text_edits(options.md_text, edits));
}
