/**
 * TypeScript language features inside the JavaScript of an MDX document.
 *
 * The TypeScript server is run as a child and shown each MDX document as the
 * TSX file ./virtual.ts builds from it. A request whose cursor is in an
 * import, a tag or an expression is passed to it with the position translated,
 * and what it answers is translated back. A request anywhere else is not
 * handled here at all, and falls through to the Markdown features.
 *
 * The editor sees one server. It never learns the TSX file exists.
 */

import { type ChildProcess, spawn } from "node:child_process";
import type {
  ClientCapabilities,
  CompletionItem,
  CompletionList,
  Diagnostic,
  InitializeParams,
  Location,
  LocationLink,
  Position,
  Range,
  ServerCapabilities,
  TextEdit,
  WorkspaceEdit,
} from "vscode-languageserver-protocol";
import {
  createMessageConnection,
  type MessageConnection,
  StreamMessageReader,
  StreamMessageWriter,
} from "vscode-languageserver-protocol/node";
import { buildVirtual, VIRTUAL_SUFFIX, type VirtualDocument } from "./virtual.ts";

/** What the bridge needs from the server that owns the editor's connection. */
export interface BridgeHost {
  log(message: string): void;
  /** Publish diagnostics again for every open document. */
  republish(): void;
}

interface OpenDocument {
  text: string;
  virtual: VirtualDocument;
  version: number;
  /** Whether the child has been sent `didOpen` for it yet. */
  sent: boolean;
}

/**
 * Diagnostics that say something about this arrangement and nothing about
 * the user's code, so they are never shown.
 *
 * - 7026, 2875, 17004: the project has no JSX types or runtime configured.
 *   MDX pages are compiled by the site's own toolchain, which brings its own.
 * - 6133, 6192, 6196, 6198: unused names. An import used only in prose that
 *   was blanked out would be reported, wrongly.
 */
const IGNORED_CODES = new Set<unknown>([7026, 2875, 17004, 6133, 6192, 6196, 6198]);

/** How long after the last change the child is asked for diagnostics. */
const DIAGNOSTIC_DELAY_MS = 300;

/** Requests about one position that TypeScript alone answers; Markdown has no equivalent. */
const SCRIPT_ONLY_METHODS = [
  "textDocument/signatureHelp",
  "textDocument/typeDefinition",
  "textDocument/implementation",
  "textDocument/documentHighlight",
] as const;

/** The marker left on a completion item so its `resolve` finds its way back to the child. */
interface ItemOrigin {
  mdx: string;
  inner: unknown;
}

const is_origin = (data: unknown): data is ItemOrigin =>
  typeof data === "object" && data !== null && typeof (data as ItemOrigin).mdx === "string";

/** Whether an answer has nothing in it, so the Markdown features should be asked instead. */
function is_empty(result: unknown): boolean {
  if (result === null || result === undefined) return true;
  if (Array.isArray(result)) return result.length === 0;
  const items = (result as { items?: unknown }).items;
  return Array.isArray(items) && items.length === 0;
}

export class MdxBridge {
  private readonly documents = new Map<string, OpenDocument>();
  private readonly diagnostics = new Map<string, Diagnostic[]>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly host: BridgeHost;
  private command: string[];
  private enabled = true;

  private client_capabilities: ClientCapabilities = {};
  private root_uri: string | null = null;
  private folders: InitializeParams["workspaceFolders"] = null;

  private process: ChildProcess | undefined;
  /** Resolves to the child's connection once it has answered `initialize`, or undefined if it could not start. */
  private starting: Promise<MessageConnection | undefined> | undefined;

  constructor(host: BridgeHost, command: string[]) {
    this.host = host;
    this.command = command;
  }

  /** Take the editor's side of `initialize`, to be repeated to the child when it starts. */
  initialize(params: InitializeParams, options: { enabled?: unknown; cmd?: unknown } | undefined): void {
    this.client_capabilities = params.capabilities;
    this.root_uri = params.rootUri ?? null;
    this.folders = params.workspaceFolders ?? null;
    if (options?.enabled === false) this.enabled = false;
    if (Array.isArray(options?.cmd) && options.cmd.every((part) => typeof part === "string")) {
      if (options.cmd.length > 0) this.command = options.cmd as string[];
    }
  }

  /** What `initialize` should add to the capabilities it answers with. */
  capabilities(): ServerCapabilities {
    if (!this.enabled) return {};
    return {
      signatureHelpProvider: { triggerCharacters: ["(", ",", "<"], retriggerCharacters: [")"] },
      typeDefinitionProvider: true,
      implementationProvider: true,
      documentHighlightProvider: true,
    };
  }

  /** Extra characters that should ask for completion, on top of the Markdown ones. */
  completionTriggers(): string[] {
    return this.enabled ? [".", "<", "@", "`", " "] : [];
  }

  /** Register the requests only TypeScript answers. */
  register(connection: MessageConnection): void {
    for (const method of SCRIPT_ONLY_METHODS) {
      connection.onRequest<unknown, unknown>(method, (params: unknown) => {
        return this.forward(method, params as PositionParams) ?? null;
      });
    }

    connection.onRequest<unknown, unknown>("completionItem/resolve", (item: CompletionItem) => {
      if (!is_origin(item.data)) return item;
      const { mdx, inner } = item.data;
      const document = this.documents.get(mdx);
      if (document === undefined) return item;

      return this.request("completionItem/resolve", { ...item, data: inner }).then((resolved) =>
        resolved === undefined ? item : this.item_to_source(mdx, document, resolved as CompletionItem),
      );
    });
  }

  /** The editor opened or changed the MDX document at `uri`. */
  changed(uri: string, text: string): void {
    if (!this.enabled) return;
    const known = this.documents.get(uri);
    const document: OpenDocument = {
      text,
      virtual: buildVirtual(text),
      version: (known?.version ?? 0) + 1,
      sent: known?.sent ?? false,
    };
    this.documents.set(uri, document);

    void this.connection().then((child) => {
      // Superseded while the child was starting: the newer change sends itself.
      if (child === undefined || this.documents.get(uri) !== document) return;
      const textDocument = { uri: uri + VIRTUAL_SUFFIX, version: document.version };
      if (document.sent) {
        void child.sendNotification("textDocument/didChange", {
          textDocument,
          contentChanges: [{ text: document.virtual.code }],
        });
      } else {
        document.sent = true;
        void child.sendNotification("textDocument/didOpen", {
          textDocument: { ...textDocument, languageId: "typescriptreact", text: document.virtual.code },
        });
      }
      this.diagnose_soon(uri);
    });
  }

  /** The editor closed the MDX document at `uri`. */
  closed(uri: string): void {
    const document = this.documents.get(uri);
    if (document === undefined) return;
    this.documents.delete(uri);
    this.diagnostics.delete(uri);
    clearTimeout(this.timers.get(uri));
    this.timers.delete(uri);

    if (document.sent) {
      void this.connection().then((child) =>
        child?.sendNotification("textDocument/didClose", {
          textDocument: { uri: uri + VIRTUAL_SUFFIX },
        }),
      );
    }
  }

  /** What TypeScript last said is wrong with the JavaScript of `uri`. */
  diagnosticsFor(uri: string): Diagnostic[] {
    return this.diagnostics.get(uri) ?? [];
  }

  /** Pass on file changes, which the child relies on to notice edits to modules on disk. */
  watchedFilesChanged(params: unknown): void {
    if (this.starting === undefined) return;
    void this.connection().then((child) =>
      child?.sendNotification("workspace/didChangeWatchedFiles", params),
    );
  }

  /**
   * Pass a request about one position to TypeScript.
   *
   * Undefined when the position is not in JavaScript, which tells the caller
   * the request is its own to answer. Otherwise a promise for the translated
   * answer, itself undefined when TypeScript had nothing to say.
   */
  forward(method: string, params: PositionParams): Promise<unknown> | undefined {
    const uri = params.textDocument.uri;
    const document = this.documents.get(uri);
    if (!this.enabled || document === undefined) return undefined;

    const position = document.virtual.toVirtual(params.position);
    if (position === undefined) return undefined;

    return this.request(method, {
      ...params,
      textDocument: { uri: uri + VIRTUAL_SUFFIX },
      position,
    }).then((result) => {
      // The document may have changed while the child was thinking; the
      // positions are translated by the document as it is now, which is what
      // the editor is showing.
      const current = this.documents.get(uri) ?? document;
      const translated = this.to_source(method, uri, current, result);
      return is_empty(translated) ? undefined : translated;
    });
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.process?.kill();
  }

  // --- the child ---

  /** The child's connection, starting the child on first use. */
  private connection(): Promise<MessageConnection | undefined> {
    this.starting ??= this.start();
    return this.starting;
  }

  private async start(): Promise<MessageConnection | undefined> {
    const [executable, ...args] = this.command;
    if (executable === undefined) return undefined;

    const child = spawn(executable, args, { stdio: ["pipe", "pipe", "ignore"] });
    this.process = child;

    // `spawn` reports a missing executable as an event, not a throw.
    const failed = new Promise<undefined>((resolve) => {
      child.once("error", (error) => {
        this.host.log(`typescript: cannot start ${executable}: ${error.message}`);
        this.enabled = false;
        resolve(undefined);
      });
    });
    child.once("exit", () => {
      // Start afresh on the next request, with every document to be opened again.
      this.process = undefined;
      this.starting = undefined;
      for (const document of this.documents.values()) document.sent = false;
    });

    const connection = createMessageConnection(
      new StreamMessageReader(child.stdout),
      new StreamMessageWriter(child.stdin),
    );
    // The child asks for things a client would grant. It is told yes and then
    // left to do without: nothing it registers for changes what is asked of it.
    connection.onRequest("client/registerCapability", () => null);
    connection.onRequest("client/unregisterCapability", () => null);
    connection.onRequest("window/workDoneProgress/create", () => null);
    connection.onRequest("workspace/configuration", (p: { items?: unknown[] }) =>
      (p.items ?? []).map(() => null),
    );
    connection.onRequest("workspace/applyEdit", () => ({ applied: false }));
    connection.onError(() => undefined);
    connection.listen();

    const initialized = connection
      .sendRequest("initialize", {
        processId: process.pid,
        rootUri: this.root_uri,
        workspaceFolders: this.folders,
        capabilities: {
          ...this.client_capabilities,
          textDocument: {
            ...this.client_capabilities.textDocument,
            // Diagnostics are pulled, whatever the editor itself prefers.
            diagnostic: { dynamicRegistration: false, relatedDocumentSupport: false },
          },
        },
      })
      .then(
        () => {
          void connection.sendNotification("initialized", {});
          return connection;
        },
        (error: unknown) => {
          this.host.log(`typescript: initialize failed: ${String(error)}`);
          return undefined;
        },
      );

    return Promise.race([initialized, failed]);
  }

  /** Ask the child, answering undefined if it is not there or the request fails. */
  private async request(method: string, params: unknown): Promise<unknown> {
    const child = await this.connection();
    if (child === undefined) return undefined;
    try {
      return await child.sendRequest(method, params);
    } catch (error) {
      this.host.log(`typescript: ${method}: ${String(error)}`);
      return undefined;
    }
  }

  private diagnose_soon(uri: string): void {
    clearTimeout(this.timers.get(uri));
    this.timers.set(
      uri,
      setTimeout(() => void this.diagnose(uri), DIAGNOSTIC_DELAY_MS),
    );
  }

  private async diagnose(uri: string): Promise<void> {
    const asked = this.documents.get(uri);
    if (asked === undefined) return;

    const report = (await this.request("textDocument/diagnostic", {
      textDocument: { uri: uri + VIRTUAL_SUFFIX },
    })) as { items?: Diagnostic[] } | undefined;

    const document = this.documents.get(uri);
    // Changed since asking: a newer request is already on its way.
    if (document === undefined || document !== asked) return;

    const found: Diagnostic[] = [];
    // A document the parser refused already carries that error, and the TSX
    // built from it is malformed in ways that are not the user's to fix.
    for (const diagnostic of document.virtual.exact ? (report?.items ?? []) : []) {
      if (IGNORED_CODES.has(diagnostic.code)) continue;
      const range = document.virtual.rangeToSource(diagnostic.range);
      if (range === undefined) continue;
      const { relatedInformation: _, ...rest } = diagnostic;
      found.push({ ...rest, range });
    }

    this.diagnostics.set(uri, found);
    this.host.republish();
  }

  // --- translating answers back ---

  private to_source(method: string, uri: string, document: OpenDocument, result: unknown): unknown {
    if (result === null || result === undefined) return result;
    const virtual = document.virtual;

    switch (method) {
      case "textDocument/hover": {
        const { range, ...rest } = result as { range?: Range };
        const mapped = range === undefined ? undefined : virtual.rangeToSource(range);
        return mapped === undefined ? rest : { ...rest, range: mapped };
      }

      case "textDocument/completion": {
        const list: CompletionList = Array.isArray(result)
          ? { isIncomplete: false, items: result as CompletionItem[] }
          : (result as CompletionList);
        const { editRange } = list.itemDefaults ?? {};
        const defaults = { ...list.itemDefaults };
        if (editRange !== undefined) {
          const mapped =
            "start" in editRange
              ? virtual.rangeToSource(editRange)
              : this.both(virtual, editRange.insert, editRange.replace);
          if (mapped === undefined) delete defaults.editRange;
          else defaults.editRange = mapped;
        }
        return {
          ...list,
          ...(list.itemDefaults === undefined ? {} : { itemDefaults: defaults }),
          items: list.items.map((item) => this.item_to_source(uri, document, item)),
        };
      }

      case "textDocument/definition":
      case "textDocument/typeDefinition":
      case "textDocument/implementation":
      case "textDocument/references": {
        const locations = (Array.isArray(result) ? result : [result]) as (Location | LocationLink)[];
        return locations
          .map((location) => this.location_to_source(virtual, location))
          .filter((location) => location !== undefined);
      }

      case "textDocument/documentHighlight":
        return (result as { range: Range }[])
          .map((highlight) => {
            const range = virtual.rangeToSource(highlight.range);
            return range === undefined ? undefined : { ...highlight, range };
          })
          .filter((highlight) => highlight !== undefined);

      case "textDocument/prepareRename": {
        const answer = result as Range | { range: Range; placeholder: string } | { defaultBehavior: boolean };
        if ("start" in answer) return virtual.rangeToSource(answer) ?? null;
        if ("range" in answer) {
          const range = virtual.rangeToSource(answer.range);
          return range === undefined ? null : { ...answer, range };
        }
        return answer;
      }

      case "textDocument/rename":
        return this.edit_to_source(result as WorkspaceEdit);

      default:
        return result;
    }
  }

  /** Both ranges translated, or undefined if either cannot be. */
  private both(virtual: VirtualDocument, insert: Range, replace: Range) {
    const mapped_insert = virtual.rangeToSource(insert);
    const mapped_replace = virtual.rangeToSource(replace);
    return mapped_insert === undefined || mapped_replace === undefined
      ? undefined
      : { insert: mapped_insert, replace: mapped_replace };
  }

  private item_to_source(uri: string, document: OpenDocument, item: CompletionItem): CompletionItem {
    const { textEdit, additionalTextEdits, data, ...rest } = item;
    const translated: CompletionItem = { ...rest, data: { mdx: uri, inner: data } satisfies ItemOrigin };

    if (textEdit !== undefined) {
      if ("range" in textEdit) {
        const range = document.virtual.rangeToSource(textEdit.range);
        if (range !== undefined) translated.textEdit = { ...textEdit, range };
      } else {
        const ranges = this.both(document.virtual, textEdit.insert, textEdit.replace);
        if (ranges !== undefined) translated.textEdit = { ...textEdit, ...ranges };
      }
    }

    if (additionalTextEdits !== undefined) {
      translated.additionalTextEdits = additionalTextEdits
        .map((edit) => this.text_edit_to_source(document, edit))
        .filter((edit) => edit !== undefined);
    }
    return translated;
  }

  /**
   * One edit of the TSX as an edit of the source.
   *
   * An edit that cannot be placed is usually a new import: TypeScript adds it
   * at the top of the file, where the source may have front matter or prose.
   * Such an insertion is moved to the first line an import may go on.
   */
  private text_edit_to_source(document: OpenDocument, edit: TextEdit): TextEdit | undefined {
    const range = document.virtual.rangeToSource(edit.range);
    if (range !== undefined) return { ...edit, range };

    const { start, end } = edit.range;
    const insertion = start.line === end.line && start.character === end.character;
    const source_lines = document.text.split("\n");
    if (!insertion || start.line >= source_lines.length || !/^\s*import\b/.test(edit.newText)) {
      return undefined;
    }

    const at: Position = { line: document.virtual.importLine, character: 0 };
    const statement = edit.newText.endsWith("\n") ? edit.newText : `${edit.newText}\n`;
    // MDX wants a blank line between an import and the prose after it.
    const following = source_lines[at.line] ?? "";
    const separated = following.trim() === "" || /^\s*(?:import|export)\b/.test(following);
    return { range: { start: at, end: at }, newText: separated ? statement : `${statement}\n` };
  }

  /** A location as the editor should see it: untouched unless it is in one of the TSX files. */
  private location_to_source(
    origin: VirtualDocument,
    location: Location | LocationLink,
  ): Location | LocationLink | undefined {
    if ("targetUri" in location) {
      const target = this.virtual_of(location.targetUri);
      const originSelectionRange =
        location.originSelectionRange === undefined
          ? undefined
          : origin.rangeToSource(location.originSelectionRange);
      const { originSelectionRange: _, ...rest } = location;
      const base = originSelectionRange === undefined ? rest : { ...rest, originSelectionRange };
      if (target === undefined) return base;

      const targetRange = target.virtual.rangeToSource(location.targetRange);
      const targetSelectionRange = target.virtual.rangeToSource(location.targetSelectionRange);
      if (targetRange === undefined || targetSelectionRange === undefined) return undefined;
      return { ...base, targetUri: target.uri, targetRange, targetSelectionRange };
    }

    const target = this.virtual_of(location.uri);
    if (target === undefined) return location;
    const range = target.virtual.rangeToSource(location.range);
    return range === undefined ? undefined : { uri: target.uri, range };
  }

  /** The open document a TSX uri stands for, if it is one of ours. */
  private virtual_of(uri: string): { uri: string; document: OpenDocument; virtual: VirtualDocument } | undefined {
    if (!uri.endsWith(VIRTUAL_SUFFIX)) return undefined;
    const source = uri.slice(0, -VIRTUAL_SUFFIX.length);
    const document = this.documents.get(source);
    return document === undefined ? undefined : { uri: source, document, virtual: document.virtual };
  }

  private edit_to_source(edit: WorkspaceEdit): WorkspaceEdit {
    const translated: WorkspaceEdit = { ...edit };

    if (edit.changes !== undefined) {
      translated.changes = {};
      for (const [uri, edits] of Object.entries(edit.changes)) {
        const target = this.virtual_of(uri);
        if (target === undefined) translated.changes[uri] = edits;
        else {
          translated.changes[target.uri] = edits
            .map((one) => this.text_edit_to_source(target.document, one))
            .filter((one) => one !== undefined);
        }
      }
    }

    if (edit.documentChanges !== undefined) {
      translated.documentChanges = edit.documentChanges.map((change) => {
        if (!("textDocument" in change)) return change;
        const target = this.virtual_of(change.textDocument.uri);
        if (target === undefined) return change;
        return {
          // No version: the editor knows the source by its own count, not the child's.
          textDocument: { uri: target.uri, version: null },
          edits: change.edits
            .map((one) => this.text_edit_to_source(target.document, one as TextEdit))
            .filter((one) => one !== undefined),
        };
      });
    }
    return translated;
  }
}

/** The shape every request about one position in one document shares. */
export interface PositionParams {
  textDocument: { uri: string };
  position: Position;
}
