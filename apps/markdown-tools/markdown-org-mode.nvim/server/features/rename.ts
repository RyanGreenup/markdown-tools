/**
 * Renaming the things links point at by name: a heading, a reference label, a
 * footnote key.
 *
 * Renaming a file is a different request with the same aim; see
 * ../workspace/rename.ts.
 */

import type { Position, Range, TextEdit } from "vscode-languageserver-protocol";
import type { DocumentInfo, LabelDefinition, LabelReference } from "../workspace/extract.ts";
import { sameAnchor, slugOf } from "../workspace/slug.ts";
import { offsetAt, rangeOf, type Span, touches } from "../workspace/text.ts";
import type { Workspace } from "../workspace/workspace.ts";

/** What sits under the cursor that can be renamed. */
type Subject =
  | { kind: "heading"; span: Span; slug: string }
  | { kind: "label"; span: Span; identifier: string; footnote: boolean };

function subject_at(info: DocumentInfo, offset: number): Subject | undefined {
  const heading = info.headings.find((entry) => touches(entry.span, offset));
  if (heading !== undefined && heading.text !== "") {
    return { kind: "heading", span: heading.text_span, slug: heading.slug };
  }

  const groups: [(LabelDefinition | LabelReference)[], boolean][] = [
    [info.references, false],
    [info.definitions, false],
    [info.footnote_references, true],
    [info.footnote_definitions, true],
  ];
  for (const [entries, footnote] of groups) {
    const entry = entries.find((candidate) => touches(candidate.label_span, offset));
    if (entry !== undefined) {
      return { kind: "label", span: entry.label_span, identifier: entry.identifier, footnote };
    }
  }
  return undefined;
}

/** The range a rename at `position` would replace, or null where nothing can be renamed. */
export function prepareRename(workspace: Workspace, path: string, position: Position): Range | null {
  const info = workspace.document(path);
  if (info === undefined) return null;
  const subject = subject_at(info, offsetAt(info.line_starts, position));
  return subject === undefined ? null : rangeOf(info.line_starts, subject.span);
}

/** The edits renaming what is at `position` to `new_name`, keyed by path. Undefined where nothing can be renamed. */
export function rename(
  workspace: Workspace,
  path: string,
  position: Position,
  new_name: string,
): Map<string, TextEdit[]> | undefined {
  const info = workspace.document(path);
  if (info === undefined) return undefined;
  const subject = subject_at(info, offsetAt(info.line_starts, position));
  if (subject === undefined) return undefined;

  const edits = new Map<string, TextEdit[]>();
  const add = (to: string, edit: TextEdit) => {
    const list = edits.get(to);
    if (list === undefined) edits.set(to, [edit]);
    else list.push(edit);
  };

  if (subject.kind === "label") {
    const entries = subject.footnote
      ? [...info.footnote_definitions, ...info.footnote_references]
      : [...info.definitions, ...info.references];
    for (const entry of entries) {
      if (entry.identifier !== subject.identifier) continue;
      add(path, { range: rangeOf(info.line_starts, entry.label_span), newText: new_name });
    }
    return edits;
  }

  add(path, { range: rangeOf(info.line_starts, subject.span), newText: new_name });

  // Every link that named the heading by its old anchor now names the new one.
  const anchor = slugOf(new_name);
  for (const edge of workspace.linksTo(path)) {
    if (edge.target.anchor === undefined || !sameAnchor(edge.target.anchor, subject.slug)) continue;
    const from = workspace.document(edge.from);
    if (from === undefined) continue;

    const hash = edge.link.destination.indexOf("#");
    const start = edge.link.dest.start + hash + 1;
    add(edge.from, {
      range: rangeOf(from.line_starts, { start, end: edge.link.dest.end }),
      // A wiki link names the heading in its own words; a path by its anchor.
      newText: edge.link.kind === "wiki" ? new_name : anchor,
    });
  }
  return edits;
}
