/**
 * Following links: document links, go to definition, references and hover.
 *
 * Each takes the workspace and a place in a document and answers in protocol
 * terms. None of them reads the disk; what they know, ../workspace told them.
 */

import { posix } from "node:path";
import type {
  DocumentLink,
  Hover,
  Location,
  Position,
  Range,
} from "vscode-languageserver-protocol";
import type { DocumentInfo, HeadingInfo, LabelDefinition, LabelReference } from "../workspace/extract.ts";
import { isDocument, pathToUri } from "../workspace/paths.ts";
import { sameAnchor } from "../workspace/slug.ts";
import { offsetAt, rangeOf, touches } from "../workspace/text.ts";
import type { FileTarget, Workspace } from "../workspace/workspace.ts";

const ORIGIN: Range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };

/** Schemes an editor can be trusted to open from a document link. */
const OPENABLE = /^(?:https?|mailto|ftp):/i;

/** The heading `target` names, if it names one that exists. */
function heading_of(workspace: Workspace, target: FileTarget): HeadingInfo | undefined {
  return target.anchor === undefined || target.anchor === ""
    ? undefined
    : workspace.heading(target.path, target.anchor);
}

/** Where `target` is, as a location an editor can jump to. */
function location_of(workspace: Workspace, target: FileTarget): Location {
  const info = workspace.document(target.path);
  const heading = heading_of(workspace, target);
  return {
    uri: pathToUri(target.path),
    range: info !== undefined && heading !== undefined ? rangeOf(info.line_starts, heading.span) : ORIGIN,
  };
}

export function documentLinks(workspace: Workspace, path: string): DocumentLink[] {
  const info = workspace.document(path);
  if (info === undefined) return [];

  const links: DocumentLink[] = [];
  for (const link of info.links) {
    const range = rangeOf(info.line_starts, link.dest);
    const target = workspace.resolve(path, link);

    if (target?.kind === "external") {
      if (OPENABLE.test(link.destination)) links.push({ range, target: link.destination });
    } else if (target?.exists === true) {
      const line = location_of(workspace, target).range.start.line;
      // `#L<n>` is how an editor is told which line of the file to open at.
      links.push({ range, target: pathToUri(target.path) + (line > 0 ? `#L${String(line + 1)}` : "") });
    }
  }
  return links;
}

/** A label definition or use under `offset`, and which list it came from. */
function label_at(info: DocumentInfo, offset: number) {
  const find = <T extends LabelDefinition | LabelReference>(list: T[]) =>
    list.find((entry) => touches(entry.span, offset));

  const reference = find(info.references);
  if (reference !== undefined) return { footnote: false, identifier: reference.identifier };
  const footnote = find(info.footnote_references);
  if (footnote !== undefined) return { footnote: true, identifier: footnote.identifier };

  // Only the label of a definition counts as being "on" it: the rest of a
  // `[label]: dest` line is the destination, which is a link of its own.
  const on_label = (entry: LabelDefinition) => touches(entry.label_span, offset);
  const definition = info.definitions.find(on_label);
  if (definition !== undefined) return { footnote: false, identifier: definition.identifier };
  const note = info.footnote_definitions.find(on_label);
  if (note !== undefined) return { footnote: true, identifier: note.identifier };
  return undefined;
}

export function definition(workspace: Workspace, path: string, position: Position): Location[] {
  const info = workspace.document(path);
  if (info === undefined) return [];
  const offset = offsetAt(info.line_starts, position);

  const link = workspace.linkAt(path, offset);
  if (link !== undefined && link.kind !== "definition") {
    const target = workspace.resolve(path, link);
    return target?.kind === "file" && target.exists ? [location_of(workspace, target)] : [];
  }

  const label = label_at(info, offset);
  if (label !== undefined) {
    const definitions = label.footnote ? info.footnote_definitions : info.definitions;
    return definitions
      .filter((entry) => entry.identifier === label.identifier)
      .map((entry) => ({ uri: pathToUri(path), range: rangeOf(info.line_starts, entry.span) }));
  }

  // On the destination of a `[label]: dest` line, follow the destination.
  if (link !== undefined) {
    const target = workspace.resolve(path, link);
    return target?.kind === "file" && target.exists ? [location_of(workspace, target)] : [];
  }
  return [];
}

/** Every link in the workspace leading to `path`, narrowed to `slug` when one is given. */
function links_to(workspace: Workspace, path: string, slug: string | undefined): Location[] {
  const locations: Location[] = [];
  for (const edge of workspace.linksTo(path)) {
    if (slug !== undefined && !sameAnchor(edge.target.anchor ?? "", slug)) continue;
    const from = workspace.document(edge.from);
    if (from === undefined) continue;
    locations.push({ uri: pathToUri(edge.from), range: rangeOf(from.line_starts, edge.link.span) });
  }
  return locations;
}

export function references(
  workspace: Workspace,
  path: string,
  position: Position,
  include_declaration: boolean,
): Location[] {
  const info = workspace.document(path);
  if (info === undefined) return [];
  const offset = offsetAt(info.line_starts, position);
  const here = (span: { start: number; end: number }): Location => ({
    uri: pathToUri(path),
    range: rangeOf(info.line_starts, span),
  });

  const label = label_at(info, offset);
  if (label !== undefined) {
    const uses = label.footnote ? info.footnote_references : info.references;
    const definitions = label.footnote ? info.footnote_definitions : info.definitions;
    return [...(include_declaration ? definitions : []), ...uses]
      .filter((entry) => entry.identifier === label.identifier)
      .map((entry) => here(entry.span));
  }

  // On a link: everything else pointing where it points.
  const link = workspace.linkAt(path, offset);
  if (link !== undefined) {
    const target = workspace.resolve(path, link);
    if (target?.kind !== "file") return [];
    const heading = heading_of(workspace, target);
    return [
      ...(include_declaration && target.exists ? [location_of(workspace, target)] : []),
      ...links_to(workspace, target.path, heading?.slug),
    ];
  }

  // On a heading: links to that heading. The first heading stands for the
  // document as well, so it also answers for links to the file as a whole.
  const heading = info.headings.find((entry) => touches(entry.span, offset));
  if (heading !== undefined) {
    const whole_file = heading === info.headings[0];
    return [
      ...(include_declaration ? [here(heading.span)] : []),
      ...(whole_file ? links_to(workspace, path, undefined) : links_to(workspace, path, heading.slug)),
    ];
  }

  return [];
}

/** How many lines of a target a hover shows before trailing off. */
const PREVIEW_LINES = 24;

const IMAGE = /\.(?:png|jpe?g|gif|svg|webp|avif|bmp|ico)$/i;

export function hover(workspace: Workspace, path: string, position: Position): Hover | null {
  const info = workspace.document(path);
  if (info === undefined) return null;

  const link = workspace.linkAt(path, offsetAt(info.line_starts, position));
  if (link === undefined) return null;
  const target = workspace.resolve(path, link);
  if (target?.kind !== "file") return null;

  const range = rangeOf(info.line_starts, link.dest);
  const root = workspace.rootOf(target.path);
  const shown = root === undefined ? target.path : posix.relative(root, target.path);

  if (!target.exists) {
    return { range, contents: { kind: "markdown", value: `No file at \`${shown}\`` } };
  }

  if (IMAGE.test(target.path)) {
    const image = `![${posix.basename(target.path)}](${pathToUri(target.path)})`;
    return { range, contents: { kind: "markdown", value: `\`${shown}\`\n\n${image}` } };
  }

  const to = workspace.document(target.path);
  if (to === undefined || !isDocument(target.path)) {
    return { range, contents: { kind: "markdown", value: `\`${shown}\`` } };
  }

  const heading = heading_of(workspace, target);
  const section = heading === undefined ? to.text : to.text.slice(heading.span.start, heading.section_end);
  const lines = section.trimEnd().split("\n");
  const preview = lines.slice(0, PREVIEW_LINES).join("\n") + (lines.length > PREVIEW_LINES ? "\n\n..." : "");
  const missing =
    target.anchor !== undefined && target.anchor !== "" && heading === undefined
      ? `\n\nNo heading \`#${target.anchor}\` in this file.`
      : "";

  return {
    range,
    contents: { kind: "markdown", value: `\`${shown}\`${missing}\n\n---\n\n${preview}` },
  };
}
