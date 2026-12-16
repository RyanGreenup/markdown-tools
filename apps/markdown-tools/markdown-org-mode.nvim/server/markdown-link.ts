// Reading and writing a markdown link, in every spelling markdown has for one.
//
// Org's `C-c C-l` is one key for three jobs: on a link it edits it, on a region
// it wraps it, and on neither it writes a new one. The same key here, and the
// same three jobs, with the document deciding which.
//
// Five spellings arrive as three node types, which is the whole difficulty:
//
//     [text](url)          link           inline
//     ![alt](url)          image          image
//     <url>                link           autolink
//     https://example      link           bare
//     [[target|text]]      link           wiki
//     [text][id]           linkReference  reference
//
// satteri normalises the middle three into ordinary `link` nodes - a wikilink
// arrives with `url` set to its target and no trace of the brackets it was
// written with - so the node alone cannot say what was typed. The source text
// at the node's own offsets can, and that is what `form_of` reads. Getting this
// right is what stops an edit from quietly rewriting `<https://x>` as
// `[https://x](https://x)`.
//
// Editing is deliberately allowed to change the spelling, in the one direction
// that adds information: give an autolink display text and it becomes an inline
// link; take an inline link's text away and it collapses back to an autolink. A
// wikilink stays a wikilink, being a different namespace rather than a
// different spelling.
//
// A new link is written as a reference by default, its destination moved to a
// definition below the block it sits in, so the prose reads as prose:
//
//     some text regarding [some link]
//
//     [some link]: http://localhost:38080/
//
// `reference: false` writes `[some link](http://localhost:38080/)` instead.
// Only new links are affected: an existing link keeps the spelling it has.
//
// As everywhere else here the text is edited, never re-serialized - see the
// header of ./markdown-list.ts for why.

import { visit } from "unist-util-visit";
import type { Definition, Image, Link, LinkReference, Root } from "mdast";
import { err, ok, type Result } from "neverthrow";
import { parseTree } from "./parse/document.ts";
import type { Position as LspPosition, TextEdit } from "vscode-languageserver-protocol";
import { hasPosition, type WithPosition } from "./markdown-heading.ts";
import { apply_text_edits, insert_edit, type Insertion, is_blank, offset_at } from "./markdown-edits.ts";
import { definition_line } from "./markdown-footnote.ts";

/** How a link was written, which decides how a rewrite of it is written back. */
export type LinkForm = "inline" | "image" | "autolink" | "bare" | "wiki" | "reference";

/** A destination needing `<>` around it: markdown cannot hold these bare. */
const NEEDS_ANGLES = /[\s()]/;

/** What the client is told about the link under the cursor, and all it needs. */
export interface FoundLink {
  form: LinkForm;
  /** Where it points. A reference reports its definition's url, not its label. */
  url: string;
  /** What is shown, empty where the spelling has no room for it. */
  text: string;
}

/** A link located in the source, with everything a rewrite of it needs. */
interface LocatedLink extends FoundLink {
  /** The link's own span, as offsets into the document */
  start: number;
  end: number;
  title: string | null;
  /** Reference links only: the label, and the definition to rewrite alongside. */
  identifier?: string;
  reference_type?: LinkReference["referenceType"];
  definition?: { start: number; end: number; title: string | null };
}

export interface LinkAtOptions {
  /** The markdown text to act on */
  md_text: string;
  /** Line to act on. 1-indexed, matching mdast positions - the first line is 1, not 0 */
  start_line: number;
  /** Column to act on, 0-indexed as the LSP counts it */
  character: number;
}

export interface SetLinkOptions extends LinkAtOptions {
  /**
   * Last line of a selection, 1-indexed, and the column just past its end.
   *
   * Their absence is the difference between editing and wrapping, so a
   * selection inside one line still has to set them.
   */
  end_line?: number | undefined;
  end_character?: number | undefined;
  /** Where the link should point. Empty is refused: a link needs a destination. */
  url: string;
  /** What it should show. Empty writes whichever spelling needs no text. */
  text: string;
  /**
   * Write a new link as `[text]` with a `[text]: url` definition below its
   * block, rather than as `[text](url)`. Defaults to true.
   *
   * Only a new link or a wrapped selection is affected; a link already there
   * keeps its spelling. Text that cannot be a label (brackets, a line break)
   * falls back to an inline link.
   */
  reference?: boolean | undefined;
}

/** The 0-indexed LSP position of `offset` in `text`. */
function position_at(text: string, offset: number): LspPosition {
  const before = text.slice(0, offset);
  const line = before.split("\n").length - 1;
  const start = before.lastIndexOf("\n") + 1;
  return { line, character: offset - start };
}

/**
 * Where the cursor sits after `text` has been written at `from`.
 *
 * Counted forward from the position rather than read back out of the document
 * at `from + text.length`: that offset indexes the document as it was, and what
 * the cursor wants is the document as it will be.
 */
function advance(from: LspPosition, text: string): LspPosition {
  const lines = text.split("\n");
  const last = lines.at(-1) ?? "";
  if (lines.length === 1) return { line: from.line, character: from.character + last.length };
  return { line: from.line + lines.length - 1, character: last.length };
}

/**
 * Which spelling produced this `link` node, read off the source it covers.
 *
 * The node cannot say. A wikilink, an autolink and a bare url all arrive as
 * `link`, and only the characters at its offsets tell them apart.
 */
function form_of(source: string): Exclude<LinkForm, "image" | "reference"> {
  if (source.startsWith("[[")) return "wiki";
  if (source.startsWith("<")) return "autolink";
  if (source.startsWith("[")) return "inline";
  return "bare";
}

/**
 * The source a node's children cover, which is the link's display text.
 *
 * Sliced from the document rather than taken off the children's values,
 * because the values are the rendered text: `[**bold**](url)` has one `strong`
 * child whose own child is `bold`, and rewriting the link from that would
 * quietly drop the emphasis.
 */
function children_source(md_text: string, node: Link | LinkReference): string {
  const first = node.children[0];
  const last = node.children.at(-1);
  if (first === undefined || last === undefined) return "";
  if (!hasPosition(first) || !hasPosition(last)) return "";

  return md_text.slice(first.position.start.offset ?? 0, last.position.end.offset ?? 0);
}

/**
 * The display half of a wikilink: what follows the `|`, and nothing when there
 * is no `|` at all.
 *
 * `[[Target]]` shows its target, so it has no display text of its own to edit,
 * and reporting the target as text would offer to rewrite it in two places.
 */
function wiki_text(source: string): string {
  const inner = source.slice(2, -2);
  const bar = inner.indexOf("|");
  return bar === -1 ? "" : inner.slice(bar + 1);
}

/**
 * The innermost link covering `offset`, or undefined where there is none.
 *
 * Innermost because links nest: an image inside a link is the more specific
 * answer for a cursor inside the image. The walk is `visit`, which is pre-order,
 * so the last match is the deepest.
 */
function locate_link(md_text: string, offset: number): LocatedLink | undefined {
  const ast = parseTree(md_text);

  const definitions = new Map<string, WithPosition<Definition>>();
  visit(ast, "definition", (node) => {
    if (hasPosition(node)) definitions.set(node.identifier, node);
  });

  let found: LocatedLink | undefined;
  const covers = (node: { position: { start: { offset?: number }; end: { offset?: number } } }) => {
    const start = node.position.start.offset ?? 0;
    const end = node.position.end.offset ?? 0;
    return start <= offset && offset < end;
  };

  visit(ast, (node) => {
    if (!hasPosition(node)) return;

    if (node.type === "image") {
      const image = node as WithPosition<Image>;
      if (!covers(image)) return;
      found = {
        form: "image",
        url: image.url,
        text: image.alt ?? "",
        title: image.title ?? null,
        start: image.position.start.offset ?? 0,
        end: image.position.end.offset ?? 0,
      };
      return;
    }

    if (node.type === "link") {
      const link = node as WithPosition<Link>;
      if (!covers(link)) return;

      const start = link.position.start.offset ?? 0;
      const end = link.position.end.offset ?? 0;
      const source = md_text.slice(start, end);
      const form = form_of(source);

      found = {
        form,
        url: link.url,
        // An autolink and a bare url show their destination and nothing else,
        // so there is no text to prefill and an empty answer leaves them alone.
        text:
          form === "wiki"
            ? wiki_text(source)
            : form === "inline"
              ? children_source(md_text, link)
              : "",
        title: link.title ?? null,
        start,
        end,
      };
      return;
    }

    if (node.type === "linkReference") {
      const reference = node as WithPosition<LinkReference>;
      if (!covers(reference)) return;

      // Always present: a `[text][id]` whose `[id]:` is missing is not parsed
      // as a reference at all, only as the characters it is written with.
      const definition = definitions.get(reference.identifier);
      found = {
        form: "reference",
        url: definition?.url ?? "",
        text: children_source(md_text, reference),
        title: definition?.title ?? null,
        start: reference.position.start.offset ?? 0,
        end: reference.position.end.offset ?? 0,
        identifier: reference.identifier,
        reference_type: reference.referenceType,
        definition:
          definition === undefined
            ? undefined
            : {
                start: definition.position.start.offset ?? 0,
                end: definition.position.end.offset ?? 0,
                title: definition.title ?? null,
              },
      };
    }
  });

  return found;
}

/** A destination as it goes between the parentheses, with its optional title. */
function destination(url: string, title: string | null): string {
  const target = NEEDS_ANGLES.test(url) ? `<${url}>` : url;
  return title === null ? target : `${target} "${title}"`;
}

/**
 * A link written in `form`, or in the nearest form that can hold what it is
 * given.
 *
 * Text is what decides. A spelling with nowhere to put it - an autolink, a bare
 * url - becomes an inline link the moment there is some, and an inline link
 * whose text is taken away collapses to an autolink rather than being written
 * as `[](url)`, which renders as an empty click target. A wikilink is left in
 * its own namespace either way: `[[Target]]` gains a `|alias` rather than
 * turning into a url.
 */
export function render_link(
  form: LinkForm,
  url: string,
  text: string,
  title: string | null = null,
): string {
  if (form === "wiki") return text === "" ? `[[${url}]]` : `[[${url}|${text}]]`;
  if (form === "image") return `![${text}](${destination(url, title)})`;
  if (text === "") return `<${url}>`;
  return `[${text}](${destination(url, title)})`;
}

/** A label as CommonMark matches one: case-folded, with whitespace collapsed. */
function normalize_label(label: string): string {
  return label.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Whether `text` can be written as a reference label as it stands.
 *
 * Brackets would end or nest the label, and a line break would leave the
 * definition's label split over two lines. Both are legal with enough
 * escaping, but an inline link is the plainer answer for such text.
 */
function can_label(text: string): boolean {
  return text.trim() !== "" && !/[[\]\n]/.test(text) && text.length <= 999;
}

/**
 * A label for `url` shown as `text`, and whether its definition still has to
 * be written.
 *
 * The text itself where it is free, or already points at `url` - two links to
 * one place share a definition. A label taken by another url is suffixed
 * `-2`, `-3` and so on until it is free or matches.
 */
function choose_label(
  definitions: Map<string, string>,
  text: string,
  url: string,
): { label: string; exists: boolean } {
  for (let n = 1; ; n++) {
    const label = n === 1 ? text : `${text}-${String(n)}`;
    const taken = definitions.get(normalize_label(label));
    if (taken === undefined) return { label, exists: false };
    if (taken === url) return { label, exists: true };
  }
}

/**
 * A new link written as a reference: `[text]` over `from` to `to`, and its
 * definition below the block it sits in. Undefined where the text cannot be a
 * label, for the caller to fall back to an inline link.
 */
function reference_insertion(
  md_text: string,
  from: number,
  to: number,
  url: string,
  text: string,
): Insertion | undefined {
  if (!can_label(text)) return undefined;

  const ast = parseTree(md_text);
  const definitions = new Map<string, string>();
  visit(ast, "definition", (node) => {
    definitions.set(normalize_label(node.label ?? node.identifier), node.url);
  });

  const { label, exists } = choose_label(definitions, text, url);

  // A shortcut `[text]` followed by `(`, `[` or `:` would be read as the start
  // of an inline link, a full reference or a definition, so it is collapsed
  // to `[text][]` there, which means the same thing and cannot be misread.
  const next = md_text.charAt(to);
  const body =
    label !== text ? `[${text}][${label}]` : /[([:]/.test(next) ? `[${text}][]` : `[${text}]`;

  const start = position_at(md_text, from);
  const end = position_at(md_text, to);
  const reference_edit: TextEdit = { range: { start, end }, newText: body };
  const cursor = advance(start, body);

  if (exists) return { edits: [reference_edit], line: cursor.line, character: cursor.character };

  const lines = md_text.split("\n");
  // Below the block the link ends in, and never above the link itself: between
  // blocks `definition_line` answers the cursor's own line, and a definition
  // written there would push the link down under it.
  const at = Math.max(definition_line(md_text, end.line + 1), end.line + 1);
  const before = lines[at - 1];
  const after = lines[at];
  // Blank lines either side for the reason the footnote gives: a definition
  // pressed against a paragraph reads as part of it.
  const definition = [
    ...(before !== undefined && !is_blank(before) ? [""] : []),
    `[${label}]: ${destination(url, null)}`,
    ...(after !== undefined && !is_blank(after) ? [""] : []),
  ];
  const definition_edit = insert_edit(lines, at, definition).edit;

  // At the end of a file with no trailing newline the definition lands where
  // the link ends, and two inserts at one position apply in whichever order
  // the client likes, so they are merged into one. See the footnote insert.
  const collides =
    definition_edit.range.start.line === end.line &&
    definition_edit.range.start.character === end.character;

  return {
    edits: collides
      ? [{ ...reference_edit, newText: body + definition_edit.newText }]
      : [reference_edit, definition_edit],
    line: cursor.line,
    character: cursor.character,
  };
}

/**
 * The link under the cursor, for a client about to prompt for its replacement.
 *
 * `null` rather than an error where there is none: most of a document is not a
 * link, and "write a new one here" is the ordinary answer, not a failure.
 */
export function markdownLinkAt(options: LinkAtOptions): Result<FoundLink | null, string> {
  const { md_text, start_line, character } = options;

  if (start_line < 1) {
    return err(
      "Line number must be >= 1, note the first line is 1, not 0 as the AST uses a 1-index",
    );
  }

  const lines = md_text.split("\n");
  if (lines[start_line - 1] === undefined) {
    return err(`Line ${start_line} is not in the document`);
  }

  const found = locate_link(md_text, offset_at(lines, { line: start_line - 1, character }));
  if (found === undefined) return ok(null);

  return ok({ form: found.form, url: found.url, text: found.text });
}

/**
 * Writes a link, returning the minimal set of LSP edits and where the cursor
 * should end up.
 *
 * Three jobs behind one entry point, chosen the way the key that calls it is
 * chosen: a selection is wrapped, a link under the cursor is rewritten in the
 * spelling it was written in, and anything else has a new link inserted at the
 * cursor. New and wrapped links are references unless `reference` is false.
 *
 * @returns The insertion, or why none was made: a line below 1, a line past the
 * end of the document, or no destination.
 */
export function markdownLinkSetEdits(options: SetLinkOptions): Result<Insertion, string> {
  const { md_text, start_line, character, end_line, end_character, url, text } = options;
  const as_reference = options.reference ?? true;

  if (start_line < 1) {
    return err(
      "Line number must be >= 1, note the first line is 1, not 0 as the AST uses a 1-index",
    );
  }

  const target = url.trim();
  if (target === "") return err("A link needs somewhere to point");

  const lines = md_text.split("\n");
  if (lines[start_line - 1] === undefined) {
    return err(`Line ${start_line} is not in the document`);
  }

  const from = offset_at(lines, { line: start_line - 1, character });

  // A selection wraps, whatever it is sitting on. Its own source is the display
  // text, so nothing was prompted for but the destination.
  if (end_line !== undefined && end_character !== undefined) {
    if (lines[end_line - 1] === undefined) {
      return err(`Line ${end_line} is not in the document`);
    }

    const to = offset_at(lines, { line: end_line - 1, character: end_character });
    if (to <= from) return err("The selection is empty");

    const selected = md_text.slice(from, to);
    const reference = as_reference
      ? reference_insertion(md_text, from, to, target, selected)
      : undefined;
    return ok(reference ?? replacement(md_text, from, to, render_link("inline", target, selected)));
  }

  const found = locate_link(md_text, from);
  if (found === undefined) {
    const reference = as_reference
      ? reference_insertion(md_text, from, from, target, text)
      : undefined;
    return ok(reference ?? replacement(md_text, from, from, render_link("inline", target, text)));
  }

  const written = render_link(found.form, target, text, found.title);

  // A reference keeps its label and sends the destination to the definition,
  // which is the whole point of the spelling: the url lives in one place.
  if (found.form === "reference" && found.identifier !== undefined) {
    const label = found.identifier;
    // Empty text is not an empty link target here: a reference with nothing
    // between its brackets shows nothing at all, so it falls back to the label,
    // which is what a collapsed reference already displays.
    const shown = text === "" ? label : text;
    // A collapsed `[id][]` or a shortcut `[id]` shows its own label. While the
    // text still is the label, the source already says exactly that and is left
    // alone; once it is not, the reference has to be written out in full for
    // the text to have anywhere to live.
    const body =
      found.reference_type !== "full" && shown === label
        ? md_text.slice(found.start, found.end)
        : `[${shown}][${label}]`;

    const edits: TextEdit[] = [
      {
        range: {
          start: position_at(md_text, found.start),
          end: position_at(md_text, found.end),
        },
        newText: body,
      },
    ];

    // A reference always has one. `[text][id]` with no `[id]:` under it is not
    // a reference at all - CommonMark leaves it as the literal characters, and
    // so does the tree - which is why this is a refusal rather than a branch
    // that writes the missing definition.
    if (found.definition === undefined) {
      return err(`No definition for the reference [${label}]`);
    }

    edits.push({
      range: {
        start: position_at(md_text, found.definition.start),
        end: position_at(md_text, found.definition.end),
      },
      newText: `[${label}]: ${destination(target, found.definition.title)}`,
    });

    const cursor = advance(position_at(md_text, found.start), body);
    return ok({ edits, line: cursor.line, character: cursor.character });
  }

  return ok(replacement(md_text, found.start, found.end, written));
}

/** One edit replacing `start` to `end` with `newText`, and the cursor past it. */
function replacement(md_text: string, start: number, end: number, newText: string): Insertion {
  const from = position_at(md_text, start);
  const cursor = advance(from, newText);
  return {
    edits: [{ range: { start: from, end: position_at(md_text, end) }, newText }],
    line: cursor.line,
    character: cursor.character,
  };
}

/**
 * Writes a link, returning the whole rewritten document.
 *
 * Equivalent to applying `markdownLinkSetEdits`, which is how it is
 * implemented. Prefer the edits where you can: they say what changed.
 */
export function markdownLinkSet(options: SetLinkOptions): Result<string, string> {
  return markdownLinkSetEdits(options).map((insertion) =>
    apply_text_edits(options.md_text, insertion.edits),
  );
}

/**
 * The 0-indexed line a new definition goes before, and whether it follows a
 * definition there: past the top-level block
 * holding `line`, and past any definitions already stacked under it, so a
 * paragraph's references collect in one run below it rather than each new one
 * pushing in ahead of the last.
 *
 * Top-level for the reason ./markdown-footnote.ts gives: a definition indented
 * under a list item belongs to the item, so one taken from a list clears it.
 */
function stacked_definition_line(
  ast: Root,
  line: number,
): { at: number; stacked: boolean } {
  if (ast.type !== "root") return { at: line, stacked: false };

  const blocks = ast.children.filter(hasPosition);
  let index = blocks.findIndex(
    (child) => child.position.start.line <= line && line <= child.position.end.line,
  );
  if (index === -1) return { at: line, stacked: false };

  let stacked = false;
  while (blocks[index + 1]?.type === "definition") {
    index++;
    stacked = true;
  }
  return { at: blocks[index]!.position.end.line, stacked };
}

/**
 * Turns the inline link under the cursor into a reference, returning the
 * minimal set of LSP edits and where the cursor should end up.
 *
 *     [text](url)    becomes    [text]
 *
 *                               [text]: url
 *
 * The text is the label, written as a shortcut reference. A definition already
 * holding that label is reused when it points at the same place; when it points
 * somewhere else the label is numbered - `[text][text 2]` - rather than the
 * link being quietly sent to the other destination.
 *
 * @returns The insertion, or why none was made: no link under the cursor, a
 * link that is not inline, or text that cannot be a label.
 */
export function markdownLinkToReferenceEdits(options: LinkAtOptions): Result<Insertion, string> {
  const { md_text, start_line, character } = options;

  if (start_line < 1) {
    return err(
      "Line number must be >= 1, note the first line is 1, not 0 as the AST uses a 1-index",
    );
  }

  const lines = md_text.split("\n");
  if (lines[start_line - 1] === undefined) {
    return err(`Line ${start_line} is not in the document`);
  }

  const found = locate_link(md_text, offset_at(lines, { line: start_line - 1, character }));
  if (found === undefined) return err("No link under the cursor");
  if (found.form === "reference") return err("This link is already a reference");
  if (found.form !== "inline") return err("Only an inline link can become a reference");

  const text = found.text;
  if (text.trim() === "") return err("A link with no text has no label to reference it by");
  // An unescaped bracket would end the label early, and the reference would
  // stop parsing as one.
  if (/(?<!\\)[[\]]/.test(text)) return err("Link text with brackets cannot be a label");

  const ast = parseTree(md_text);
  const definitions = new Map<string, Definition>();
  visit(ast, "definition", (node) => {
    definitions.set(normalize_label(node.identifier), node);
  });

  let label = text;
  let reuse = false;
  for (let n = 2; ; n++) {
    const existing = definitions.get(normalize_label(label));
    if (existing === undefined) break;
    if (existing.url === found.url && (existing.title ?? null) === found.title) {
      reuse = true;
      break;
    }
    label = `${text} ${String(n)}`;
  }

  const body = label === text ? `[${text}]` : `[${text}][${label}]`;
  const link_start = position_at(md_text, found.start);
  const link_edit: TextEdit = {
    range: { start: link_start, end: position_at(md_text, found.end) },
    newText: body,
  };
  const cursor = { line: link_start.line, character: link_start.character + 1 };

  if (reuse) return ok({ edits: [link_edit], ...cursor });

  const { at, stacked } = stacked_definition_line(ast, start_line);
  const before = lines[at - 1];
  const after = lines[at];
  // Stacked straight under an earlier definition, or set off by a blank line
  // from anything else, which a definition cannot interrupt.
  const blank_before = before !== undefined && !is_blank(before) && !stacked;
  const blank_after = after !== undefined && !is_blank(after);

  const definition_edit = insert_edit(lines, at, [
    ...(blank_before ? [""] : []),
    `[${label}]: ${destination(found.url, found.title)}`,
    ...(blank_after ? [""] : []),
  ]).edit;

  // The link at the very end of a file with no trailing newline: both edits
  // then sit on one position, and which goes first would be up to the client,
  // so they are merged, as ./markdown-footnote.ts merges its pair.
  const collides =
    definition_edit.range.start.line === link_edit.range.end.line &&
    definition_edit.range.start.character === link_edit.range.end.character;

  return ok({
    edits: collides
      ? [{ ...link_edit, newText: body + definition_edit.newText }]
      : [link_edit, definition_edit],
    ...cursor,
  });
}
