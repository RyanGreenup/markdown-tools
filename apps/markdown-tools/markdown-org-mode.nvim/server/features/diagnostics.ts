/** What is wrong with a document's links, and with its MDX. */

import type { Diagnostic } from "vscode-languageserver-protocol";
import { isDocument } from "../workspace/paths.ts";
import { rangeOf } from "../workspace/text.ts";
import type { Workspace } from "../workspace/workspace.ts";

const SOURCE = "markdown-org-mode-lsp";

/** `DiagnosticSeverity` values, named. */
const SEVERITY = { error: 1, warning: 2, hint: 4 } as const;

export function linkDiagnostics(workspace: Workspace, path: string): Diagnostic[] {
  const info = workspace.document(path);
  if (info === undefined) return [];

  const diagnostics: Diagnostic[] = info.errors.map((error) => {
    const position = { line: error.line - 1, character: error.column - 1 };
    return {
      range: { start: position, end: { line: position.line, character: position.character + 1 } },
      severity: SEVERITY.error,
      source: SOURCE,
      code: "mdx-syntax",
      message: error.message,
    };
  });

  for (const { link, target } of workspace.linksFrom(path)) {
    // A module the bundler cannot find is the TypeScript server's to report,
    // and it knows about aliases and packages this graph does not.
    if (link.kind === "import") continue;
    const range = rangeOf(info.line_starts, link.dest);

    if (!target.exists) {
      // A path from the root that matches no file is as likely to be a route
      // the site serves as a mistake, so without a route provider it is only
      // a hint.
      const rooted = target.via === "root";
      diagnostics.push({
        range,
        severity: rooted ? SEVERITY.hint : SEVERITY.warning,
        source: SOURCE,
        code: "broken-link",
        message:
          target.via === "wiki"
            ? `No page named "${target.path}" in the workspace`
            : rooted
              ? `No file at "${link.destination}" from the workspace root. If it is a site route, enable a route provider.`
              : `No file at "${link.destination}"`,
      });
      continue;
    }

    if (target.anchor === undefined || target.anchor === "" || !isDocument(target.path)) continue;
    if (workspace.heading(target.path, target.anchor) === undefined) {
      diagnostics.push({
        range,
        severity: SEVERITY.warning,
        source: SOURCE,
        code: "missing-anchor",
        message: `No heading "#${target.anchor}" in the linked file`,
      });
    }
  }

  return diagnostics;
}
