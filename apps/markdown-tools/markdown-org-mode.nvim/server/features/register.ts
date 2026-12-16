/**
 * The standard language features, connected to the protocol.
 *
 * Everything in this folder but this file is a function from the workspace to
 * an answer. This file owns the workspace, keeps it current from what the
 * client reports, and registers one handler per request that calls the
 * matching function.
 */

import { type SiteMap, SiteRoutes } from "../routes/sites.ts";
import type {
  CompletionParams,
  DefinitionParams,
  Diagnostic,
  DocumentLinkParams,
  DocumentSymbolParams,
  FoldingRangeParams,
  HoverParams,
  InitializeParams,
  Position,
  PrepareRenameParams,
  ReferenceParams,
  RenameParams,
  ServerCapabilities,
  TextEdit,
  WorkspaceEdit,
  WorkspaceSymbolParams,
} from "vscode-languageserver-protocol";
import type { MessageConnection } from "vscode-languageserver-protocol/node";
import type { Language } from "../parse/document.ts";
import { isDocument, pathToUri, uriToPath } from "../workspace/paths.ts";
import { type Move, renameEdits } from "../workspace/rename.ts";
import { loadWorkspace, readDocument } from "../workspace/scan.ts";
import { Workspace } from "../workspace/workspace.ts";
import { completion } from "./completion.ts";
import { linkDiagnostics } from "./diagnostics.ts";
import { definition, documentLinks, hover, references } from "./navigation.ts";
import { documentSymbols, foldingRanges, workspaceSymbols } from "./outline.ts";
import { prepareRename, rename } from "./rename.ts";

/** What this module needs from the server that owns the connection. */
export interface Host {
  log(message: string): void;
  /** Whether the editor currently holds the document at `uri`. */
  isOpen(uri: string): boolean;
  /** Publish diagnostics again for every open document. */
  republish(): void;
  /**
   * Offer a request about one position to whoever answers for the JavaScript
   * in an MDX document.
   *
   * Undefined means the position is prose, and the request is answered here.
   * A promise of undefined means it was JavaScript but there was nothing to
   * say, and here is asked after all: a link written as an attribute value
   * sits inside a tag, and only this side knows where it leads.
   */
  forward?(method: string, params: { textDocument: { uri: string }; position: Position }): Promise<unknown> | undefined;
  /** Files changed on disk; relayed for whoever else is counting on being told. */
  filesChanged?(params: unknown): void;
  /** Characters that should ask for completion, besides the ones links need. */
  completionTriggers?(): string[];
}

/** The parts of the file-operation notifications read here; they share one shape. */
interface FileEvents {
  files: { uri: string }[];
}
interface RenameEvents {
  files: { oldUri: string; newUri: string }[];
}
interface WatchedEvents {
  /** `type` is 1 for created, 2 for changed, 3 for deleted. */
  changes: { uri: string; type: number }[];
}

/** Edits keyed by path, as the protocol wants them: keyed by uri. */
function workspace_edit(edits: Map<string, TextEdit[]>): WorkspaceEdit {
  const changes: Record<string, TextEdit[]> = {};
  for (const [path, list] of edits) changes[pathToUri(path)] = list;
  return { changes };
}

/** How long file changes are gathered before the editor is asked to map the sites again. */
const SITE_REFRESH_MS = 300;

export class WorkspaceFeatures {
  readonly workspace = new Workspace();
  /** The routes of the sites the editor has mapped. Empty until it sends one. */
  private readonly sites = new SiteRoutes((path) => this.workspace.has(path));
  private site_refresh: ReturnType<typeof setTimeout> | undefined;
  private roots: string[] = [];
  private watches_files = false;
  private readonly connection: MessageConnection;
  private readonly host: Host;

  constructor(connection: MessageConnection, host: Host) {
    this.connection = connection;
    this.host = host;
    this.register();
  }

  /** What `initialize` should add to the capabilities it answers with. */
  capabilities(): ServerCapabilities {
    // Every file and folder: an asset moving matters as much as a document.
    const everything = { filters: [{ scheme: "file", pattern: { glob: "**/*" } }] };
    return {
      documentLinkProvider: { resolveProvider: false },
      definitionProvider: true,
      referencesProvider: true,
      hoverProvider: true,
      completionProvider: {
        triggerCharacters: ["[", "(", "#", "/", "^", '"', "'", ...(this.host.completionTriggers?.() ?? [])],
        // Resolving is only ever needed for an item TypeScript supplied; the
        // handler for it lives with the bridge.
        resolveProvider: true,
      },
      renameProvider: { prepareProvider: true },
      documentSymbolProvider: true,
      workspaceSymbolProvider: true,
      foldingRangeProvider: true,
      workspace: {
        workspaceFolders: { supported: true },
        fileOperations: {
          willRename: everything,
          didRename: everything,
          didCreate: everything,
          didDelete: everything,
        },
      },
    };
  }

  /** Note the workspace folders, and whether the client can watch files for us. */
  initialize(params: InitializeParams): void {
    const folders = params.workspaceFolders?.map((folder) => folder.uri) ?? [];
    if (folders.length === 0 && params.rootUri != null) folders.push(params.rootUri);

    this.roots = folders
      .map(uriToPath)
      .filter((path): path is string => path !== undefined)
      // No trailing slash, so `root + "/"` is always a prefix test.
      .map((path) => (path.length > 1 ? path.replace(/\/+$/, "") : path));
    this.workspace.setRoots(this.roots);
    this.watches_files =
      params.capabilities.workspace?.didChangeWatchedFiles?.dynamicRegistration === true;
  }

  /** Read the workspace off the disk. Open documents answer at once; the rest as this finishes. */
  async initialized(): Promise<void> {
    if (this.watches_files) {
      void this.connection
        .sendRequest("client/registerCapability", {
          registrations: [
            {
              id: "markdown-org-mode-watch",
              method: "workspace/didChangeWatchedFiles",
              registerOptions: { watchers: [{ globPattern: "**/*" }] },
            },
          ],
        })
        .then(undefined, (error: unknown) => this.host.log(`watch registration: ${String(error)}`));
    }

    await loadWorkspace(
      this.workspace,
      this.roots,
      (path) => this.host.isOpen(pathToUri(path)),
      (message) => this.host.log(message),
    );
    this.host.republish();
  }

  /** The editor opened or changed a document. */
  documentChanged(uri: string, text: string, language: Language): void {
    const path = uriToPath(uri);
    if (path !== undefined) this.workspace.setDocument(path, text, language);
  }

  /** The editor let go of a document: what is on disk is the truth again. */
  documentClosed(uri: string): void {
    const path = uriToPath(uri);
    if (path !== undefined) void readDocument(this.workspace, path).then(() => this.host.republish());
  }

  diagnostics(uri: string): Diagnostic[] {
    const path = uriToPath(uri);
    return path === undefined ? [] : linkDiagnostics(this.workspace, path);
  }

  /** Take a file the editor is not holding into the workspace, or refresh it. */
  private async refresh(path: string): Promise<void> {
    this.workspace.addFile(path);
    if (isDocument(path) && !this.host.isOpen(pathToUri(path))) {
      await readDocument(this.workspace, path);
    }
  }

  /**
   * The set of files changed, so a site may serve something else now. The
   * editor owns the maps, so it is asked to draw them again.
   */
  private sites_stale(): void {
    if (this.sites.roots.length === 0) return;
    clearTimeout(this.site_refresh);
    this.site_refresh = setTimeout(() => {
      void this.connection.sendNotification("markdownOrgMode/refreshSites", {
        roots: this.sites.roots,
      });
    }, SITE_REFRESH_MS);
  }

  private register(): void {
    const { connection, workspace } = this;
    /** Register a request about one place in one document, answering `fallback` for a uri that is not a file. */
    const at = <P extends { textDocument: { uri: string } }, R>(
      method: string,
      fallback: R,
      handle: (path: string, params: P) => R,
    ) => {
      // Typed as `unknown` on the wire: the connection's own result type also
      // admits an error object, which a bare type parameter cannot be shown
      // to exclude. `handle` is what keeps each answer honest.
      connection.onRequest<unknown, unknown>(method, async (params: P) => {
        if ("position" in params) {
          const answer = await this.host.forward?.(
            method,
            params as P & { position: Position },
          );
          if (answer !== undefined) return answer;
        }
        const path = uriToPath(params.textDocument.uri);
        return path === undefined ? fallback : handle(path, params);
      });
    };

    at("textDocument/documentLink", [], (path, _: DocumentLinkParams) => documentLinks(workspace, path));
    at("textDocument/definition", [], (path, p: DefinitionParams) => definition(workspace, path, p.position));
    at("textDocument/references", [], (path, p: ReferenceParams) =>
      references(workspace, path, p.position, p.context.includeDeclaration),
    );
    at("textDocument/hover", null, (path, p: HoverParams) => hover(workspace, path, p.position));
    at("textDocument/completion", [], (path, p: CompletionParams) => completion(workspace, path, p.position));
    at("textDocument/documentSymbol", [], (path, _: DocumentSymbolParams) => documentSymbols(workspace, path));
    at("textDocument/foldingRange", [], (path, _: FoldingRangeParams) => foldingRanges(workspace, path));
    at("textDocument/prepareRename", null, (path, p: PrepareRenameParams) =>
      prepareRename(workspace, path, p.position),
    );
    at<RenameParams, WorkspaceEdit | null>("textDocument/rename", null, (path, p) => {
      const edits = rename(workspace, path, p.position, p.newName);
      return edits === undefined ? null : workspace_edit(edits);
    });

    connection.onRequest("workspace/symbol", (p: WorkspaceSymbolParams) => workspaceSymbols(workspace, p.query));

    // Asked before the files move, and answered with the edits that keep every
    // link pointing where it did. The client applies them, then moves the files.
    connection.onRequest("workspace/willRenameFiles", (p: RenameEvents): WorkspaceEdit | null => {
      const moves: Move[] = [];
      for (const file of p.files) {
        const from = uriToPath(file.oldUri);
        const to = uriToPath(file.newUri);
        if (from !== undefined && to !== undefined) moves.push({ from, to });
      }
      const edits = renameEdits(workspace, moves);
      return edits.size === 0 ? null : workspace_edit(edits);
    });

    connection.onNotification("workspace/didRenameFiles", (p: RenameEvents) => {
      const arrived: string[] = [];
      for (const file of p.files) {
        const from = uriToPath(file.oldUri);
        const to = uriToPath(file.newUri);
        if (from === undefined || to === undefined) continue;

        // A folder is reported as one rename, so everything under it is
        // carried across here.
        for (const known of [...workspace.allFiles()]) {
          if (known === from) arrived.push(to);
          else if (known.startsWith(`${from}/`)) arrived.push(to + known.slice(from.length));
        }
        workspace.remove(from);
      }
      void Promise.all(arrived.map((path) => this.refresh(path))).then(() => this.host.republish());
      this.sites_stale();
    });

    connection.onNotification("workspace/didCreateFiles", (p: FileEvents) => {
      const paths = p.files.map((file) => uriToPath(file.uri)).filter((path) => path !== undefined);
      void Promise.all(paths.map((path) => this.refresh(path))).then(() => this.host.republish());
      this.sites_stale();
    });

    connection.onNotification("workspace/didDeleteFiles", (p: FileEvents) => {
      for (const file of p.files) {
        const path = uriToPath(file.uri);
        if (path !== undefined) workspace.remove(path);
      }
      this.host.republish();
      this.sites_stale();
    });

    // Changes made outside the editor: a git checkout, a script, another tool.
    connection.onNotification("workspace/didChangeWatchedFiles", (p: WatchedEvents) => {
      this.host.filesChanged?.(p);
      const refreshed: Promise<void>[] = [];
      for (const change of p.changes) {
        const path = uriToPath(change.uri);
        if (path === undefined) continue;
        // A watcher reports the files inside `.git` too, and none is a link target.
        if (path.includes("/.git/") || path.includes("/node_modules/")) continue;
        if (change.type === 3) workspace.remove(path);
        else refreshed.push(this.refresh(path));
      }
      // A file that only changed keeps its route; one that came or went may not.
      if (p.changes.some((change) => change.type !== 2)) this.sites_stale();
      void Promise.all(refreshed).then(() => this.host.republish());
    });

    connection.onNotification("workspace/didChangeWorkspaceFolders", () => undefined);

    // The editor's map of one site: what it serves and where. Sent when a
    // document of the site is opened and again whenever the map is redrawn.
    // A map without routes withdraws the site.
    connection.onNotification("markdownOrgMode/site", (site: Partial<SiteMap> & { root: string }) => {
      if (Array.isArray(site.routes)) {
        this.sites.set({
          root: site.root,
          base: site.base ?? "/",
          routes: site.routes,
          assets: Array.isArray(site.assets) ? site.assets : [],
        });
      } else {
        this.sites.drop(site.root);
      }
      workspace.routes = this.sites.roots.length === 0 ? undefined : this.sites;
      workspace.invalidate();
      this.host.republish();
    });
  }
}
