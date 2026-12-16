// A language server that toggles TODO and DONE, built on commands rather than
// edits. The third of three examples; read ../python and ../typescript first.
//
// The whole point of this one is where the work lives. The other two answer
// `textDocument/codeAction` with an edit for the client to apply, so the Lua
// side has to probe, choose, resolve, and apply. Here the server owns all of
// it:
//
//   * every operation is a command, advertised in `executeCommandProvider`;
//   * the server pushes the result back with `workspace/applyEdit`, a request
//     travelling server to client, which is the direction the other examples
//     never show;
//   * code actions are thin wrappers that carry a `command` instead of an
//     `edit`, so the menu and the keymap run the same code.
//
// What that buys is on the other side of the wire: ../lua is one
// file, and the only thing it does is call `Client:exec_cmd`.

import {
  createMessageConnection,
  StreamMessageReader,
  StreamMessageWriter,
} from "vscode-languageserver-protocol/node";
import type {
  CodeAction,
  CodeActionParams,
  Diagnostic,
  DidChangeTextDocumentParams,
  DidCloseTextDocumentParams,
  DidOpenTextDocumentParams,
  ExecuteCommandParams,
  InitializeParams,
  InitializeResult,
  TextEdit,
  WorkspaceEdit,
} from "vscode-languageserver-protocol";
import { err, type Result } from "neverthrow";
import { type Language, languageOf, withLanguage } from "./parse/document.ts";
import { WorkspaceFeatures } from "./features/register.ts";
import { MdxBridge } from "./mdx/bridge.ts";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ShiftDirection } from "./markdown-heading.ts";
import { markdownShiftEditsFor, type NodeKind } from "./markdown-shift.ts";
import { markdownCodeBlockGet } from "./markdown-code-block.ts";
import { executeCode, interpreterFor, type Interpreter } from "./code-execution.ts";
import {
  collect_ids,
  DEFAULT_OUTPUT_MODE,
  ensure_block_id,
  formatter_for,
  output_edits,
  OUTPUT_FORMATTERS,
} from "./markdown-code-block-output.ts";
import { meta_string, parse_meta } from "./markdown-code-block-meta.ts";
import { apply_text_edits } from "./markdown-edits.ts";
import {
  markdownRegionGet,
  markdownRegionSetEdits,
  type Region,
  type RegionKind,
} from "./markdown-region.ts";
import { isAdmonitionType, markdownAdmonitionInsertEdits } from "./markdown-admonition.ts";
import { markdownFootnoteInsertEdits } from "./markdown-footnote.ts";
import {
  type FoundLink,
  markdownLinkAt,
  markdownLinkSetEdits,
  markdownLinkToReferenceEdits,
} from "./markdown-link.ts";
import {
  hasOutlineAt,
  type InsertRelation,
  markdownInsertEditsFor,
} from "./markdown-insert.ts";
import {
  isInTable,
  markdownTableCreateEdits,
  markdownTableFormatEdits,
  markdownTableInsertColumnEdits,
  markdownTableInsertRowEdits,
} from "./markdown-table.ts";

const TOGGLE = "todo.toggle";
const COMPLETE_ALL = "todo.completeAll";
const MARKERS = { TODO: "DONE", DONE: "TODO" } as const;

/**
 * Reading and rewriting a region of the document, in one table.
 *
 * A region is a run of whole lines a client can pull into a scratch buffer and
 * push back: the body of a fenced block, the children of a list item, the
 * contents of a section, or the body of an admonition. The ten commands differ
 * only by which kind they cut and whether they read or write, so they share one
 * handler.
 *
 * The `get` half is the only thing here that answers with data rather than an
 * edit. It exists because a client cannot ask "what am I in, and what is in it"
 * without reparsing the document, which is the duplication this server avoids.
 *
 * The `set` half takes a third argument, the text to write, so it has no code
 * action: a menu entry has nowhere to get that text from. Both halves are
 * reachable only by name, from Lua.
 *
 * `markdown.region.*` is the pair worth binding a key to - it acts on whichever
 * region the cursor is most specifically in. The ten named ones exist so a
 * caller can insist on a kind and be told when there is none, for the same
 * reason the explicit shift commands below do.
 */
const REGION_COMMANDS: Record<string, { kind: RegionKind | "auto"; verb: "get" | "set" }> = {
  "markdown.codeBlock.get": { kind: "code", verb: "get" },
  "markdown.codeBlock.setText": { kind: "code", verb: "set" },
  "markdown.listItem.get": { kind: "list", verb: "get" },
  "markdown.listItem.setText": { kind: "list", verb: "set" },
  "markdown.heading.get": { kind: "heading", verb: "get" },
  "markdown.heading.setText": { kind: "heading", verb: "set" },
  "markdown.admonition.get": { kind: "admonition", verb: "get" },
  "markdown.admonition.setText": { kind: "admonition", verb: "set" },
  "markdown.math.get": { kind: "math", verb: "get" },
  "markdown.math.setText": { kind: "math", verb: "set" },
  "markdown.footnote.get": { kind: "footnote", verb: "get" },
  "markdown.footnote.setText": { kind: "footnote", verb: "set" },
  "markdown.region.get": { kind: "auto", verb: "get" },
  "markdown.region.setText": { kind: "auto", verb: "set" },
};

/**
 * Runs the code block under the cursor and writes what it printed back.
 *
 * The org-babel operation, and the only command here that does anything outside
 * the document: it spawns an interpreter. That is also why it has no code
 * action. `todo.completeAll` has none because no cursor range can express it;
 * this one has none because a menu offered while browsing is the wrong place to
 * put "execute this". Running code should be a key the user meant to press.
 */
const EXECUTE_CODE_BLOCK = "markdown.codeBlock.execute";

/**
 * Writes a `> [!NOTE]` style admonition.
 *
 * Takes `[uri, start_line, end_line | null, type]`: the extra arguments are a
 * selection to wrap, `null` when there is none, and which callout to write. It
 * has no code action because the type has to come from somewhere, and a menu
 * with five entries per admonition would bury the rest of them.
 */
const INSERT_ADMONITION = "markdown.admonition.insert";

/**
 * Writes a footnote: the `[^key]` reference at the cursor, the definition below
 * the block it is in.
 *
 * Takes `[uri, line, character, content]`. The content has to come from the
 * client - it is the one thing the document cannot supply - which is why this
 * has no code action, for the same reason the admonition has none. The key is
 * not an argument: it is a hash of the content, so the server picks it and
 * reports it back.
 */
const INSERT_FOOTNOTE = "markdown.footnote.insert";

/**
 * Reports the link under the cursor, so a client can prompt with what is
 * already there rather than with two empty fields.
 *
 * Takes `[uri, line, character]` and answers with data rather than an edit, the
 * only other command here that does being the `get` half of `REGION_COMMANDS`,
 * and for the same reason: the client cannot know what it is looking at without
 * reparsing the document.
 */
const LINK_AT = "markdown.link.at";

/**
 * Writes a link: a new one, a rewrite of the one under the cursor, or a wrapper
 * around a selection.
 *
 * Takes `[uri, line, character, end_line | null, end_character | null, url,
 * text]`. Which of the three it does is the document's decision, not the
 * caller's, the same way an admonition insert decides between wrapping and
 * inserting: a selection wraps, a link is rewritten, anything else is written
 * fresh at the cursor.
 */
const SET_LINK = "markdown.link.set";

/**
 * Turns the inline link under the cursor into a reference: `[text]` where it
 * was, `[text]: url` below its block. Takes `[uri, line, character]` and needs
 * nothing from the client, so unlike the rest of the link commands it is also a
 * code action.
 */
const LINK_TO_REFERENCE = "markdown.link.toReference";

/**
 * An empty table at the cursor, `columns` wide with `rows` body rows.
 *
 * Takes `[uri, line, columns, rows]` and answers with a position, which is why it
 * is not one of `TABLE_COMMANDS` below: that branch has nowhere to put a size and
 * nothing to answer with. No code action either, for the reason the admonition and
 * the footnote have none - a menu entry cannot ask how big.
 */
const CREATE_TABLE = "markdown.table.create";

/**
 * Lines up the pipes of the table under the cursor.
 *
 * Unlike the shifts it has nothing to configure, so there is one command rather
 * than a table of them. It does get a code action: unlike running code, a
 * reformat offered while browsing is harmless, and unlike an admonition there
 * is nothing left to pick once the cursor says which table.
 */
const FORMAT_TABLE = "markdown.table.format";

/**
 * Adds an empty column after the one the cursor is in. The only command here
 * that reads where on the line the cursor is, so it takes `[uri, line,
 * character]` where the rest act on a whole line and take `[uri, line]`.
 */
const INSERT_TABLE_COLUMN = "markdown.table.insertColumn";

/** Adds an empty row below the one the cursor is on. Takes the usual `[uri, line]`. */
const INSERT_TABLE_ROW = "markdown.table.insertRow";

/**
 * `FORMAT_TABLE` with the refusal swallowed, for the editor's `InsertLeave` hook.
 * Leaving insert mode is not a request to format, so "line 12 is not in a table" is
 * the ordinary answer and must not become a notification, as with `todo.toggle`.
 */
const FORMAT_TABLE_QUIET = "markdown.table.formatQuiet";

/**
 * Org's `C-c C-c`: runs a block, lines up a table, or flips a `TODO`/`DONE` marker. The
 * server chooses, since choosing in the client means parsing there too. Silent on none
 * of the three, most of a document being prose. No code action, as it can spawn a process.
 */
const DWIM_AT_POINT = "markdown.dwim.atPoint";

/**
 * The reply to the `get` half of `REGION_COMMANDS`.
 *
 * A refusal is data, not a protocol error: "the cursor is not in a code block"
 * is the ordinary answer for most of a document, and an error response would
 * make the client treat it as a fault.
 */
type GetRegionReply = { ok: true; region: Region } | { ok: false; message: string };

/**
 * The reply to `INSERT_ADMONITION`.
 *
 * The line and character are where the body of the new admonition starts, so
 * the client can put the cursor in the thing it just asked for. A refusal is
 * data here for the same reason it is above.
 */
type InsertReply = { ok: true; line: number; character: number } | { ok: false; message: string };

/**
 * The reply to `INSERT_FOOTNOTE`: an `InsertReply` that also says what the
 * footnote was named, since the client asked for a footnote without knowing
 * what it would be called. The cursor it reports is just past the reference
 * rather than in the definition - the author was writing a sentence, and the
 * definition below is somewhere to come back to.
 */
type InsertFootnoteReply =
  | { ok: true; key: string; line: number; character: number }
  | { ok: false; message: string };

/**
 * The reply to `LINK_AT`.
 *
 * A `null` link is the ordinary answer, not a refusal: most of a document is
 * not a link, and the client's next move there is to prompt for a new one
 * rather than to report that something went wrong.
 */
type LinkAtReply = { ok: true; link: FoundLink | null } | { ok: false; message: string };

/**
 * Everything that moves an outline one level, in one table.
 *
 * The twelve differ only by three flags, so they share one handler, one
 * feasibility test and one code-action branch. Insertion order is both the
 * order they are advertised in and the order of the code-action menu.
 *
 * `kind: "auto"` is the pair worth binding a key to: it moves whichever outline
 * the cursor is in. The eight explicit ones exist so a caller can say which it
 * means - `:OrgMdListDemote` on a line with no list should say there is no
 * list, not quietly demote the heading above it - and they need no keybinding
 * of their own.
 */
type ShiftCommand = {
  direction: ShiftDirection;
  kind: NodeKind | "auto";
  /** Carry everything nested under the target along with it */
  subtree: boolean;
  title: string;
};

const SHIFT_COMMANDS: Record<string, ShiftCommand> = {
  "org.promote": { direction: "promote", kind: "auto", subtree: false, title: "Promote" },
  "org.demote": { direction: "demote", kind: "auto", subtree: false, title: "Demote" },
  "org.promoteSubtree": {
    direction: "promote",
    kind: "auto",
    subtree: true,
    title: "Promote with children",
  },
  "org.demoteSubtree": {
    direction: "demote",
    kind: "auto",
    subtree: true,
    title: "Demote with children",
  },
  "org.heading.promote": {
    direction: "promote",
    kind: "heading",
    subtree: false,
    title: "Promote heading",
  },
  "org.heading.demote": {
    direction: "demote",
    kind: "heading",
    subtree: false,
    title: "Demote heading",
  },
  "org.heading.promoteSubtree": {
    direction: "promote",
    kind: "heading",
    subtree: true,
    title: "Promote heading with children",
  },
  "org.heading.demoteSubtree": {
    direction: "demote",
    kind: "heading",
    subtree: true,
    title: "Demote heading with children",
  },
  "org.list.promote": {
    direction: "promote",
    kind: "list",
    subtree: false,
    title: "Promote list item",
  },
  "org.list.demote": {
    direction: "demote",
    kind: "list",
    subtree: false,
    title: "Demote list item",
  },
  "org.list.promoteSubtree": {
    direction: "promote",
    kind: "list",
    subtree: true,
    title: "Promote list item with children",
  },
  "org.list.demoteSubtree": {
    direction: "demote",
    kind: "list",
    subtree: true,
    title: "Demote list item with children",
  },
};

/**
 * The commands writing a new heading or list item.
 *
 * The same shape as `SHIFT_COMMANDS` above and for the same reasons: the two
 * `kind: "auto"` entries are the pair worth binding a key to, and the four
 * explicit ones exist so `:OrgMdInsertListChild` on a line with no list says
 * there is no list rather than quietly writing a heading.
 */
type InsertCommand = {
  relation: InsertRelation;
  kind: NodeKind | "auto";
  title: string;
};

const INSERT_COMMANDS: Record<string, InsertCommand> = {
  "org.insertSibling": { relation: "sibling", kind: "auto", title: "Insert item below" },
  "org.insertChild": { relation: "child", kind: "auto", title: "Insert child item" },
  "org.heading.insertSibling": {
    relation: "sibling",
    kind: "heading",
    title: "Insert heading below",
  },
  "org.heading.insertChild": { relation: "child", kind: "heading", title: "Insert subheading" },
  "org.list.insertSibling": {
    relation: "sibling",
    kind: "list",
    title: "Insert list item below",
  },
  "org.list.insertChild": { relation: "child", kind: "list", title: "Insert nested list item" },
};

const documents = new Map<string, string[]>();

/**
 * Whether each open document is Markdown or MDX.
 *
 * Kept beside `documents` rather than inside it because nearly every reader of
 * that map wants the lines and nothing else; the language matters only at the
 * edge of a request, where `inLanguageOf` hands it to the parser.
 */
const languages = new Map<string, Language>();

/**
 * Run a request with the language of the document it is about.
 *
 * A uri that is not open still gets an answer, from its extension, because a
 * command can arrive for a document the client has just closed.
 */
function inLanguageOf<T>(uri: unknown, run: () => T): T {
  const language =
    typeof uri === "string" ? (languages.get(uri) ?? languageOf(uri)) : ("markdown" as const);
  return withLanguage(language, run);
}

/**
 * Whether a promote may take a list item out of its enclosing list.
 *
 * Set from `initializationOptions` at initialize, so it is the editor's
 * setting rather than a per-call argument. See `ListShiftOptions` in
 * ./markdown-list.ts for what the two answers mean.
 */
let keepWithinList = true;

/**
 * Which `OUTPUT_FORMATTERS` entry decides what a run writes back.
 *
 * A setting for the same reason as `keepWithinList`: it says what a result
 * looks like in this editor. A single block can still override it by writing
 * `results=<mode>` on its own fence, which is org-babel's `:results` header
 * argument spelled the way an info string can spell it.
 */
let outputMode = DEFAULT_OUTPUT_MODE;

/** How long a block may run before it is killed. */
let executeTimeoutMs = 10_000;

/** Per-language interpreter overrides, merged over `DEFAULT_INTERPRETERS`. */
let interpreterOverrides: Record<string, Interpreter> = {};

/**
 * How many hex characters of a footnote's content hash become its key.
 *
 * A setting for the same reason as `keepWithinList`: it is a house style, not
 * something one insert should decide. Collisions widen it on their own, so this
 * is only where the widening starts.
 */
let footnoteKeyLength = 7;

/**
 * Whether a new link is written as `[text]` plus a `[text]: url` definition
 * rather than inline as `[text](url)`. A setting for the reason
 * `keepWithinList` is one.
 */
let linkReference = true;

// stdout is the protocol channel. Never console.log here.
const log = (message: string) => console.error(message);

const connection = createMessageConnection(
  new StreamMessageReader(process.stdin),
  new StreamMessageWriter(process.stdout),
);

/**
 * How long after the last change diagnostics are published.
 *
 * A change in one document can break or mend a link in another, so every open
 * document is published again, and doing that once per keystroke would be
 * wasted work.
 */
const PUBLISH_DELAY_MS = 150;

let publish_timer: NodeJS.Timeout | undefined;

/** Publish diagnostics for every open document, once things have been quiet for a moment. */
function republishSoon(): void {
  clearTimeout(publish_timer);
  publish_timer = setTimeout(() => {
    for (const uri of documents.keys()) publishDiagnostics(uri);
  }, PUBLISH_DELAY_MS);
}

/**
 * The TypeScript server to run for the JavaScript in MDX documents, unless the
 * client names another.
 *
 * The copy installed beside this file, so MDX works with nothing else set up;
 * failing that, whatever `tsc` is on the path. It has to be TypeScript 7 or
 * later: `--lsp` is the native server.
 */
function default_typescript_command(): string[] {
  const bundled = join(dirname(fileURLToPath(import.meta.url)), "..", "node_modules", ".bin", "tsc");
  return [existsSync(bundled) ? bundled : "tsc", "--lsp", "--stdio"];
}

/** TypeScript's answers for the imports, tags and expressions of MDX documents. */
const bridge = new MdxBridge({ log, republish: republishSoon }, default_typescript_command());
bridge.register(connection);

/** Links, navigation, completion, rename: everything that needs the whole workspace. */
const features = new WorkspaceFeatures(connection, {
  log,
  isOpen: (uri) => documents.has(uri),
  republish: republishSoon,
  forward: (method, params) => bridge.forward(method, params),
  filesChanged: (params) => bridge.watchedFilesChanged(params),
  completionTriggers: () => bridge.completionTriggers(),
});

/** The marker on `line`, if any, with the column it starts at. */
function markerAt(uri: string, line: number) {
  const text = documents.get(uri)?.[line];
  if (text === undefined) return undefined;
  for (const marker of Object.keys(MARKERS) as (keyof typeof MARKERS)[]) {
    const character = text.indexOf(marker);
    if (character !== -1) return { marker, character };
  }
  return undefined;
}

/** The edit that flips the marker on `line`, or nothing if there is none. */
function toggleEdit(uri: string, line: number): TextEdit | undefined {
  const found = markerAt(uri, line);
  if (!found) return undefined;
  const { marker, character } = found;
  return {
    range: {
      start: { line, character },
      end: { line, character: character + marker.length },
    },
    newText: MARKERS[marker],
  };
}

/**
 * The edits that shift the outline owning `line` one level, per `command`.
 *
 * This is the only place the two line conventions meet: LSP counts lines from
 * 0, mdast counts them from 1, and both are called `line`.
 */
function shiftEdits(uri: string, line: number, command: string): Result<TextEdit[], string> {
  const shift = SHIFT_COMMANDS[command];
  if (shift === undefined) return err(`unknown shift command ${command}`);

  const lines = documents.get(uri);
  if (lines === undefined) return err(`no open document for ${uri}`);

  return markdownShiftEditsFor(
    shift.kind,
    {
      md_text: lines.join("\n"),
      start_line: line + 1,
      include_subchildren: shift.subtree,
      keep_within_list: keepWithinList,
    },
    shift.direction,
  );
}

/**
 * The edits that replace the contents of the region owning `line` with `text`.
 *
 * Same line-convention crossing as `shiftEdits` above. `line` is the region's
 * anchor - the fence, the bullet or the heading the client was given by
 * `regionAt` - so no looking up is needed to find the region again.
 */
function regionSetEdits(
  uri: string,
  line: number,
  kind: RegionKind | "auto",
  text: string,
): Result<TextEdit[], string> {
  const lines = documents.get(uri);
  if (lines === undefined) return err(`no open document for ${uri}`);

  return markdownRegionSetEdits({
    md_text: lines.join("\n"),
    start_line: line + 1,
    kind,
    new_text: text,
  });
}

/**
 * Whether `line` is in a table, without computing what an edit to it would do.
 *
 * What the code-action menu is gated on. The three table operations all run
 * prettier to produce their edits, which is far too much work to answer "is
 * there even a table here" for a menu that is offered on every cursor hold.
 */
function isInTableAt(uri: string, line: number): boolean {
  const lines = documents.get(uri);
  return lines !== undefined && isInTable(lines.join("\n"), line + 1);
}

/**
 * Whether `line` is inside a fenced block, asked as `runCodeBlock` asks it. The companion
 * to `isInTableAt`, so `DWIM_AT_POINT` reads as one question put three times.
 * `look_up_for_block` is false here for its reason there: below a block is not in one.
 */
function inCodeBlockAt(uri: string, line: number): boolean {
  const lines = documents.get(uri);
  if (lines === undefined) return false;

  return markdownCodeBlockGet({
    md_text: lines.join("\n"),
    start_line: line + 1,
    look_up_for_block: false,
  }).isOk();
}

/**
 * The edits that line up the table owning `line`.
 *
 * Same line-convention crossing as `shiftEdits` above. An empty array is a
 * success: the table was found and is already laid out correctly.
 */
async function tableFormatEdits(uri: string, line: number): Promise<Result<TextEdit[], string>> {
  const lines = documents.get(uri);
  if (lines === undefined) return err(`no open document for ${uri}`);

  return markdownTableFormatEdits({ md_text: lines.join("\n"), start_line: line + 1 });
}

/** The edits that add a column after the one at `line`/`character`. See `tableFormatEdits`. */
async function tableInsertColumnEdits(
  uri: string,
  line: number,
  character: number,
): Promise<Result<TextEdit[], string>> {
  const lines = documents.get(uri);
  if (lines === undefined) return err(`no open document for ${uri}`);

  return markdownTableInsertColumnEdits({
    md_text: lines.join("\n"),
    start_line: line + 1,
    character,
  });
}

/** The edits that add a row below the one at `line`. See `tableFormatEdits`. */
async function tableInsertRowEdits(
  uri: string,
  line: number,
): Promise<Result<TextEdit[], string>> {
  const lines = documents.get(uri);
  if (lines === undefined) return err(`no open document for ${uri}`);

  return markdownTableInsertRowEdits({ md_text: lines.join("\n"), start_line: line + 1 });
}

type TableCommand = {
  edits: (uri: string, line: number, character: number) => Promise<Result<TextEdit[], string>>;
  /** Refuse without saying so, for a caller that did not ask by name */
  quiet?: boolean;
};

/**
 * The table operations share one dispatch branch and one advertised list, differing
 * only in what they do to the cells before prettier sees them. Only the column insert
 * reads `character`.
 */
const TABLE_COMMANDS: Record<string, TableCommand> = {
  [FORMAT_TABLE]: { edits: (uri, line) => tableFormatEdits(uri, line) },
  [FORMAT_TABLE_QUIET]: { edits: (uri, line) => tableFormatEdits(uri, line), quiet: true },
  [INSERT_TABLE_COLUMN]: { edits: tableInsertColumnEdits },
  [INSERT_TABLE_ROW]: { edits: (uri, line) => tableInsertRowEdits(uri, line) },
};

/**
 * The region containing `line`, exactly - no walking up to the block above.
 *
 * The client uses this to decide whether to open an editor at all, so "the
 * cursor happens to be below a block" has to read as no.
 */
function regionAt(uri: string, line: number, kind: RegionKind | "auto"): GetRegionReply {
  const lines = documents.get(uri);
  if (lines === undefined) return { ok: false, message: `no open document for ${uri}` };

  const found = markdownRegionGet({ md_text: lines.join("\n"), start_line: line + 1, kind });

  return found.isOk() ? { ok: true, region: found.value } : { ok: false, message: found.error };
}

const publishDiagnostics = (uri: string) => {
  const diagnostics: Diagnostic[] = (documents.get(uri) ?? []).flatMap((_, line) => {
    const found = markerAt(uri, line);
    if (!found || found.marker !== "TODO") return [];
    return [
      {
        range: {
          start: { line, character: found.character },
          end: { line, character: found.character + 4 },
        },
        severity: 4, // Hint
        source: "markdown-org-mode-lsp",
        message: "TODO here",
      },
    ];
  });
  diagnostics.push(...features.diagnostics(uri), ...bridge.diagnosticsFor(uri));
  connection.sendNotification("textDocument/publishDiagnostics", { uri, diagnostics });
};

connection.onRequest(
  "initialize",
  (p: InitializeParams): InitializeResult => {
    // A setting rather than a command argument: it says what a promote means
    // here, not what this one promote should do, and every caller of every
    // shift command wants the same answer. Absent means the default.
    const options = p.initializationOptions as
      | {
          keep_within_list?: unknown;
          output_mode?: unknown;
          execute_timeout_ms?: unknown;
          interpreters?: unknown;
          footnote_key_length?: unknown;
          link_reference?: unknown;
          typescript?: { enabled?: unknown; cmd?: unknown };
        }
      | undefined;
    if (typeof options?.keep_within_list === "boolean") {
      keepWithinList = options.keep_within_list;
    }
    // An unknown mode is a typo in the user's config, and the honest response
    // is to say so and keep the default rather than to write nothing back and
    // let them wonder why the key stopped working.
    if (typeof options?.output_mode === "string") {
      if (options.output_mode in OUTPUT_FORMATTERS) {
        outputMode = options.output_mode;
      } else {
        log(`initialize: unknown output_mode "${options.output_mode}", keeping ${outputMode}`);
      }
    }
    if (typeof options?.execute_timeout_ms === "number" && options.execute_timeout_ms > 0) {
      executeTimeoutMs = options.execute_timeout_ms;
    }
    if (options?.interpreters !== null && typeof options?.interpreters === "object") {
      interpreterOverrides = options.interpreters as Record<string, Interpreter>;
    }
    if (typeof options?.footnote_key_length === "number" && options.footnote_key_length > 0) {
      footnoteKeyLength = options.footnote_key_length;
    }
    if (typeof options?.link_reference === "boolean") {
      linkReference = options.link_reference;
    }
    log(
      `initialize: keep_within_list=${String(keepWithinList)} output_mode=${outputMode} execute_timeout_ms=${String(executeTimeoutMs)}`,
    );

    features.initialize(p);
    bridge.initialize(p, options?.typescript);

    return {
      capabilities: {
        ...features.capabilities(),
        ...bridge.capabilities(),
        textDocumentSync: 1,
        // The list is a contract: a client may call exactly these, and Neovim's
        // `Client:exec_cmd` checks it before sending anything. Omit a command
        // here and the request is silently never made.
        executeCommandProvider: {
          commands: [
            TOGGLE,
            COMPLETE_ALL,
            ...Object.keys(REGION_COMMANDS),
            INSERT_ADMONITION,
            INSERT_FOOTNOTE,
            LINK_AT,
            SET_LINK,
            LINK_TO_REFERENCE,
            EXECUTE_CODE_BLOCK,
            DWIM_AT_POINT,
            CREATE_TABLE,
            ...Object.keys(TABLE_COMMANDS),
            ...Object.keys(SHIFT_COMMANDS),
            ...Object.keys(INSERT_COMMANDS),
          ],
        },
        // No `resolveProvider`. There is nothing to resolve, because the actions
        // below carry a command rather than an edit, and a command is already as
        // cheap to offer as a string can be.
        codeActionProvider: true,
        // utf-16, because every offset here comes from String.indexOf and
        // JavaScript indexes strings by utf-16 code unit. See ../python, which
        // declares utf-32 for the same reason in the other direction.
        positionEncoding: "utf-16",
      },
      serverInfo: { name: "markdown-org-mode-lsp", version: "1" },
    };
  },
);

connection.onNotification("textDocument/didOpen", (p: DidOpenTextDocumentParams) => {
  const { uri, text } = p.textDocument;
  const language = languageOf(uri, p.textDocument.languageId);
  documents.set(uri, text.split("\n"));
  languages.set(uri, language);
  features.documentChanged(uri, text, language);
  if (language === "mdx") bridge.changed(uri, text);
  // This document at once, so the client hears about it without delay, and
  // the others shortly: opening a file can mend links that pointed at it.
  publishDiagnostics(uri);
  republishSoon();
});

// Sent once, after `initialize` is answered: the first moment the server may
// ask the client for anything, and so the place to start reading the workspace.
connection.onNotification("initialized", () => {
  void features.initialized().catch((error: unknown) => log(`workspace: ${String(error)}`));
});

connection.onNotification("textDocument/didChange", (p: DidChangeTextDocumentParams) => {
  const uri = p.textDocument.uri;
  const text = p.contentChanges.at(-1)!.text;
  documents.set(uri, text.split("\n"));
  const language = languages.get(uri) ?? languageOf(uri);
  features.documentChanged(uri, text, language);
  if (language === "mdx") bridge.changed(uri, text);
  publishDiagnostics(uri);
  republishSoon();
});

connection.onNotification("textDocument/didClose", (p: DidCloseTextDocumentParams) => {
  documents.delete(p.textDocument.uri);
  languages.delete(p.textDocument.uri);
  features.documentClosed(p.textDocument.uri);
  bridge.closed(p.textDocument.uri);
});

/**
 * The discovery surface.
 *
 * Each action carries a `command` where the other examples put an `edit`. That
 * is the layering trick: one implementation, two ways in. A beginner presses
 * `gra` and reads a menu; someone who does this fifty times a day binds the
 * command to a key and never sees the menu. Neither path duplicates the logic,
 * because both end up in `workspace/executeCommand` below.
 *
 * Only the range-scoped operation appears here. `todo.completeAll` edits every
 * open document, which no cursor range can express, so it is reachable only as
 * a command. That asymmetry is the honest argument for building on commands.
 */
async function codeActions(p: CodeActionParams): Promise<CodeAction[]> {
  const uri = p.textDocument.uri;
  const actions: CodeAction[] = [];
  for (let line = p.range.start.line; line <= p.range.end.line; line++) {
    const found = markerAt(uri, line);
    if (found) {
      actions.push({
        title: `Mark as ${MARKERS[found.marker]}`,
        kind: "refactor.rewrite",
        command: { title: "Toggle", command: TOGGLE, arguments: [uri, line] },
      });
    }
  }

  // Only the context-aware four. The eight explicit commands would offer the
  // same eight moves a second time under longer names, and the four titles read
  // correctly whichever outline the cursor turns out to be in.
  //
  // Offered only when they would succeed. Computing the edits is the cheapest
  // honest test of that, and a menu entry that reports "already level 1" when
  // chosen is worse than one that never appears.
  for (const [command, shift] of Object.entries(SHIFT_COMMANDS)) {
    if (shift.kind !== "auto") continue;
    const line = p.range.start.line;
    if (shiftEdits(uri, line, command).isOk()) {
      actions.push({
        title: shift.title,
        kind: "refactor.rewrite",
        command: { title: shift.title, command, arguments: [uri, line] },
      });
    }
  }

  // The two context-aware inserts, on the same terms as the shifts above: only
  // the `kind: "auto"` pair, because the explicit four would repeat them under
  // longer names.
  //
  // Gated on there being an outline rather than on the edits resolving, which
  // is the test the shifts use. An insert always resolves - with no heading and
  // no list it writes a level-1 heading - so that test would put both entries
  // in the menu on every line of every document, including ones with nothing
  // for the titles to be describing.
  {
    const line = p.range.start.line;
    const lines = documents.get(uri);
    if (lines !== undefined && hasOutlineAt(lines.join("\n"), line + 1)) {
      for (const [command, insert] of Object.entries(INSERT_COMMANDS)) {
        if (insert.kind !== "auto") continue;
        actions.push({
          title: insert.title,
          kind: "refactor.rewrite",
          command: { title: insert.title, command, arguments: [uri, line] },
        });
      }
    }
  }

  // The three table entries, offered only where there is a table.
  {
    const { line, character } = p.range.start;

    // One question for all three, asked of the parse rather than of prettier.
    // Off a table this is the whole cost of the table entries; the shifts above
    // already set the price of a menu at one parse each.
    if (isInTableAt(uri, line)) {
      // The reformat is the one that still has to be computed. Unlike the
      // inserts it can succeed and change nothing, and an entry that reports
      // "already tidy" when chosen is the same nuisance as a shift that reports
      // "already level 1".
      const format = await tableFormatEdits(uri, line);
      if (format.isOk() && format.value.length > 0) {
        actions.push({
          title: "Format table",
          kind: "refactor.rewrite",
          command: { title: "Format table", command: FORMAT_TABLE, arguments: [uri, line] },
        });
      }

      // The inserts always change something once there is a table, so being in
      // one is the whole of what they were ever asking.
      actions.push({
        title: "Insert table column",
        kind: "refactor.rewrite",
        command: {
          title: "Insert table column",
          command: INSERT_TABLE_COLUMN,
          arguments: [uri, line, character],
        },
      });

      actions.push({
        title: "Insert table row",
        kind: "refactor.rewrite",
        command: { title: "Insert table row", command: INSERT_TABLE_ROW, arguments: [uri, line] },
      });
    }
  }

  // Offered only on an inline link, which is the one spelling it can convert.
  {
    const { line, character } = p.range.start;
    const lines = documents.get(uri);
    const found =
      lines === undefined
        ? undefined
        : markdownLinkAt({ md_text: lines.join("\n"), start_line: line + 1, character });
    if (found?.isOk() && found.value?.form === "inline") {
      actions.push({
        title: "Convert link to reference",
        kind: "refactor.rewrite",
        command: {
          title: "Convert link to reference",
          command: LINK_TO_REFERENCE,
          arguments: [uri, line, character],
        },
      });
    }
  }

  return actions;
}

connection.onRequest("textDocument/codeAction", (p: CodeActionParams) =>
  inLanguageOf(p.textDocument.uri, () => codeActions(p)),
);

/**
 * `workspace/applyEdit` is a request the *server* sends to the *client*, the
 *  The client applies the edit to its buffers and answers `{ applied: boolean}`,
 *  which is worth awaiting as a client is entitled to refuse which would
 *  (quietly) desynchronises its own copy of the document.
 */
/**
 * A notification, so it is fire and forget: the server does not wait to find
 * out whether anyone read it. Type 2 is Warning, which Neovim routes through
 * `vim.notify`.
 */
function showMessage(message: string) {
  connection.sendNotification("window/showMessage", { type: 2, message });
}

async function applyEdit(edit: WorkspaceEdit, label: string): Promise<boolean> {
  log(`${label}: asking the client to apply the edit`);
  const response = await connection.sendRequest<{ applied: boolean }>("workspace/applyEdit", {
    label,
    edit,
  });
  if (!response?.applied) {
    log(`${label}: client refused the edit`);
    return false;
  }
  return true;
}

/**
 * Runs the block on `line` and writes what it printed back into the document.
 *
 * The one command whose work is not instantaneous, so it is the one place the
 * `async` in `executeCommand` earns its keep: the client's request stays open
 * across the child process, and the edit arrives when the run finishes.
 */
async function runCodeBlock(uri: string, line: number): Promise<void> {
  const lines = documents.get(uri);
  if (lines === undefined) return;
  const md_text = lines.join("\n");

  const found = markdownCodeBlockGet({ md_text, start_line: line + 1, look_up_for_block: false });
  // Not in a block at all. Silent, exactly like `todo.toggle` above: most of a
  // document is not a code block, and a dedicated key needs no explanation for
  // doing nothing where there is nothing to do. Note this does *not* look up
  // for the nearest block, unlike SET_CODE_BLOCK - running the block above the
  // cursor because the cursor drifted past it is not a mistake worth making.
  if (found.isErr()) return;
  const block = found.value;

  const lang = block.lang ?? "";
  if (interpreterFor(lang, interpreterOverrides) === undefined) {
    showMessage(
      lang === ""
        ? "This code block has no language on its fence, so there is nothing to run it with"
        : `No interpreter for "${lang}"`,
    );
    return;
  }

  // The link needs both ends, and the source end has to be in the document
  // before the result can point at it.
  const { id, edits: idEdits } = ensure_block_id(lines, block, collect_ids(md_text));

  const result = await executeCode({
    lang,
    code: block.value,
    timeout_ms: executeTimeoutMs,
    interpreters: interpreterOverrides,
  });
  // An `err` here is "could not run at all" - a missing binary. A program that
  // ran and failed is an `ok` carrying its traceback, and gets written back
  // like any other result.
  if (result.isErr()) {
    log(`${EXECUTE_CODE_BLOCK}: ${result.error}`);
    showMessage(result.error);
    return;
  }

  const mode = meta_string(parse_meta(block.meta), "results") ?? outputMode;
  const specs = formatter_for(mode)(result.value);

  // The output edits are computed against the document as it will read once the
  // id is in place, so `find_output_block` can see a freshly generated id.
  //
  // Both sets can still go out as one batch. The id edit appends to the opening
  // fence line and so changes no line's number, and no output edit touches that
  // line - they land on the result block's body or on the line after the
  // closing fence. The ranges are therefore in the same coordinates.
  const withId = apply_text_edits(md_text, idEdits);
  const relocated = markdownCodeBlockGet({
    md_text: withId,
    start_line: line + 1,
    look_up_for_block: false,
  });
  if (relocated.isErr()) {
    log(`${EXECUTE_CODE_BLOCK}: ${relocated.error}`);
    return;
  }

  const edits = output_edits({ md_text: withId, source: relocated.value, id, specs });
  if (edits.isErr()) {
    log(`${EXECUTE_CODE_BLOCK}: ${edits.error}`);
    showMessage(edits.error);
    return;
  }

  await applyEdit({ changes: { [uri]: [...idEdits, ...edits.value] } }, EXECUTE_CODE_BLOCK);
}

/**
 * Whichever of the three `line` sits on. Most specific first: the first two ask the
 * parse, but `markerAt` is a line-local search that would match a `TODO` written inside
 * a cell or a fence. Each arm hands off to the function the named command already calls.
 */
async function runDwim(uri: string, line: number): Promise<void> {
  if (documents.get(uri) === undefined) return;

  // One parse to choose, and `runCodeBlock` parses again to work. Passing the block
  // through would change the signature of the one command that spawns a process, to
  // save a parse on the arm already about to wait on an interpreter.
  if (inCodeBlockAt(uri, line)) return runCodeBlock(uri, line);

  if (isInTableAt(uri, line)) {
    const edits = await tableFormatEdits(uri, line);
    // The parse already said there is a table, so a refusal now is prettier declining
    // the text, not the ordinary "no table", and so is worth saying out loud.
    if (edits.isErr()) {
      log(`${DWIM_AT_POINT}: ${edits.error}`);
      showMessage(edits.error);
      return;
    }
    if (edits.value.length > 0) {
      await applyEdit({ changes: { [uri]: edits.value } }, DWIM_AT_POINT);
    }
    return;
  }

  const edit = toggleEdit(uri, line);
  if (edit === undefined) return;
  await applyEdit({ changes: { [uri]: [edit] } }, DWIM_AT_POINT);
}

async function executeCommand(
  p: ExecuteCommandParams,
): Promise<GetRegionReply | InsertReply | InsertFootnoteReply | LinkAtReply | null> {
  if (p.command === TOGGLE) {
    const [uri, line] = (p.arguments ?? []) as [string, number];
    const edit = toggleEdit(uri, line);
    // No marker on that line is not an error, it is just nothing to do. The
    // client asked politely and gets a polite no.
    if (!edit) return null;
    await applyEdit({ changes: { [uri]: [edit] } }, TOGGLE);
    return null;
  }

  if (SHIFT_COMMANDS[p.command] !== undefined) {
    const [uri, line] = (p.arguments ?? []) as [string, number];
    const result = shiftEdits(uri, line, p.command);

    // Unlike the toggle above, a refusal here is worth saying out loud: the
    // user asked for this by name, and "already level 6" explains itself far
    // better than a keypress that appears to do nothing.
    if (result.isErr()) {
      log(`${p.command}: ${result.error}`);
      showMessage(result.error);
      return null;
    }

    await applyEdit({ changes: { [uri]: result.value } }, p.command);
    return null;
  }

  const insert = INSERT_COMMANDS[p.command];
  if (insert !== undefined) {
    const [uri, line] = (p.arguments ?? []) as [string, number];
    const lines = documents.get(uri);
    if (lines === undefined) {
      log(`${p.command}: no open document for ${uri}`);
      return { ok: false, message: `no open document for ${uri}` };
    }

    const insertion = markdownInsertEditsFor(
      insert.kind,
      { md_text: lines.join("\n"), start_line: line + 1 },
      insert.relation,
    );
    if (insertion.isErr()) {
      log(`${p.command}: ${insertion.error}`);
      showMessage(insertion.error);
      return { ok: false, message: insertion.error };
    }

    // The cursor only after the client says it applied the edit, for the reason
    // the admonition insert below waits: a cursor sent for a line that was
    // never written lands in whatever is there instead.
    const applied = await applyEdit({ changes: { [uri]: insertion.value.edits } }, p.command);
    if (!applied) return { ok: false, message: "the client refused the edit" };

    return { ok: true, line: insertion.value.line, character: insertion.value.character };
  }

  const region = REGION_COMMANDS[p.command];
  if (region !== undefined) {
    if (region.verb === "get") {
      const [uri, line] = (p.arguments ?? []) as [string, number];
      // Returned rather than pushed. The client asked a question, and unlike
      // every other command here there is no edit to apply.
      return regionAt(uri, line, region.kind);
    }

    const [uri, line, text] = (p.arguments ?? []) as [string, number, string];
    const result = regionSetEdits(uri, line, region.kind, text);

    // Named explicitly by the caller, so a refusal is worth saying out loud for
    // the same reason the heading commands say theirs.
    if (result.isErr()) {
      log(`${p.command}: ${result.error}`);
      showMessage(result.error);
      return null;
    }

    await applyEdit({ changes: { [uri]: result.value } }, p.command);
    return null;
  }

  if (p.command === INSERT_ADMONITION) {
    const [uri, start, end, type] = (p.arguments ?? []) as [
      string,
      number,
      number | null,
      unknown,
    ];

    if (!isAdmonitionType(type)) {
      const message = `unknown admonition type ${JSON.stringify(type)}`;
      log(`${p.command}: ${message}`);
      return { ok: false, message };
    }

    const lines = documents.get(uri);
    if (lines === undefined) return { ok: false, message: `no open document for ${uri}` };

    // Both line arguments cross into mdast's 1-indexing here, the same way
    // `regionSetEdits` does. A null end is a cursor rather than a selection.
    const insertion = markdownAdmonitionInsertEdits({
      md_text: lines.join("\n"),
      start_line: start + 1,
      end_line: end === null ? undefined : end + 1,
      type,
    });

    if (insertion.isErr()) {
      log(`${p.command}: ${insertion.error}`);
      showMessage(insertion.error);
      return { ok: false, message: insertion.error };
    }

    // Only after the client says it applied the edit: a cursor sent for a line
    // that was never written would land in whatever is there instead.
    const applied = await applyEdit(
      { changes: { [uri]: insertion.value.edits } },
      INSERT_ADMONITION,
    );
    if (!applied) return { ok: false, message: "the client refused the edit" };

    return { ok: true, line: insertion.value.line, character: insertion.value.character };
  }

  if (p.command === INSERT_FOOTNOTE) {
    const [uri, line, character, content] = (p.arguments ?? []) as [
      string,
      number,
      number,
      unknown,
    ];

    if (typeof content !== "string") {
      const message = `footnote content must be a string, got ${JSON.stringify(content)}`;
      log(`${p.command}: ${message}`);
      return { ok: false, message };
    }

    const lines = documents.get(uri);
    if (lines === undefined) return { ok: false, message: `no open document for ${uri}` };

    // The line crosses into mdast's 1-indexing here the way every other command
    // does; the character does not, being a column rather than a line.
    const insertion = markdownFootnoteInsertEdits({
      md_text: lines.join("\n"),
      start_line: line + 1,
      character,
      content,
      key_length: footnoteKeyLength,
    });

    if (insertion.isErr()) {
      log(`${p.command}: ${insertion.error}`);
      showMessage(insertion.error);
      return { ok: false, message: insertion.error };
    }

    // Only after the client says it applied the edit, for the reason the
    // admonition above gives.
    const applied = await applyEdit({ changes: { [uri]: insertion.value.edits } }, INSERT_FOOTNOTE);
    if (!applied) return { ok: false, message: "the client refused the edit" };

    return {
      ok: true,
      key: insertion.value.key,
      line: insertion.value.line,
      character: insertion.value.character,
    };
  }

  if (p.command === LINK_AT) {
    const [uri, line, character] = (p.arguments ?? []) as [string, number, number];

    const lines = documents.get(uri);
    if (lines === undefined) return { ok: false, message: `no open document for ${uri}` };

    const found = markdownLinkAt({
      md_text: lines.join("\n"),
      start_line: line + 1,
      character,
    });

    // Quiet on a refusal, unlike the writes below. Nothing was asked for yet -
    // this is the question the key asks before it prompts - so a notification
    // here would fire before the user had done anything but press a key.
    if (found.isErr()) {
      log(`${p.command}: ${found.error}`);
      return { ok: false, message: found.error };
    }

    return { ok: true, link: found.value };
  }

  if (p.command === SET_LINK) {
    const [uri, line, character, end_line, end_character, url, text] = (p.arguments ?? []) as [
      string,
      number,
      number,
      number | null,
      number | null,
      unknown,
      unknown,
    ];

    if (typeof url !== "string" || typeof text !== "string") {
      const message = `link url and text must be strings, got ${JSON.stringify([url, text])}`;
      log(`${p.command}: ${message}`);
      return { ok: false, message };
    }

    const lines = documents.get(uri);
    if (lines === undefined) return { ok: false, message: `no open document for ${uri}` };

    // Both line arguments cross into mdast's 1-indexing here, as everywhere
    // else; the columns do not, being columns rather than lines. A null end is
    // a cursor rather than a selection.
    const insertion = markdownLinkSetEdits({
      md_text: lines.join("\n"),
      start_line: line + 1,
      character,
      end_line: end_line === null ? undefined : end_line + 1,
      end_character: end_character === null ? undefined : end_character,
      url,
      text,
      reference: linkReference,
    });

    if (insertion.isErr()) {
      log(`${p.command}: ${insertion.error}`);
      showMessage(insertion.error);
      return { ok: false, message: insertion.error };
    }

    // Only after the client says it applied the edit, for the reason the
    // admonition above gives.
    const applied = await applyEdit({ changes: { [uri]: insertion.value.edits } }, SET_LINK);
    if (!applied) return { ok: false, message: "the client refused the edit" };

    return { ok: true, line: insertion.value.line, character: insertion.value.character };
  }

  if (p.command === LINK_TO_REFERENCE) {
    const [uri, line, character] = (p.arguments ?? []) as [string, number, number];

    const lines = documents.get(uri);
    if (lines === undefined) return { ok: false, message: `no open document for ${uri}` };

    const insertion = markdownLinkToReferenceEdits({
      md_text: lines.join("\n"),
      start_line: line + 1,
      character,
    });

    // Logged but not shown, for the reason `CREATE_TABLE` gives: the client
    // notifies off the reply.
    if (insertion.isErr()) {
      log(`${p.command}: ${insertion.error}`);
      return { ok: false, message: insertion.error };
    }

    const applied = await applyEdit(
      { changes: { [uri]: insertion.value.edits } },
      LINK_TO_REFERENCE,
    );
    if (!applied) return { ok: false, message: "the client refused the edit" };

    return { ok: true, line: insertion.value.line, character: insertion.value.character };
  }

  if (p.command === CREATE_TABLE) {
    const [uri, line, columns, rows] = (p.arguments ?? []) as [string, number, number, number];
    const lines = documents.get(uri);
    if (lines === undefined) {
      log(`${p.command}: no open document for ${uri}`);
      return { ok: false, message: `no open document for ${uri}` };
    }

    const insertion = await markdownTableCreateEdits({
      md_text: lines.join("\n"),
      start_line: line + 1,
      columns,
      rows,
    });
    // Logged but not shown: the refusal travels back in the reply, and the client
    // notifies off that, so a `showMessage` here would say it twice.
    if (insertion.isErr()) {
      log(`${p.command}: ${insertion.error}`);
      return { ok: false, message: insertion.error };
    }

    // The cursor only once the client says it applied the edit, for the reason the
    // admonition insert above waits.
    const applied = await applyEdit({ changes: { [uri]: insertion.value.edits } }, CREATE_TABLE);
    if (!applied) return { ok: false, message: "the client refused the edit" };

    return { ok: true, line: insertion.value.line, character: insertion.value.character };
  }

  const table = TABLE_COMMANDS[p.command];
  if (table !== undefined) {
    const [uri, line, character] = (p.arguments ?? []) as [string, number, number | undefined];
    const result = await table.edits(uri, line, character ?? 0);

    // Named by the caller, so "not in a table" is worth saying out loud, as with the
    // shift commands. The quiet variant is the exception and only reaches the log.
    if (result.isErr()) {
      log(`${p.command}: ${result.error}`);
      if (!table.quiet) showMessage(result.error);
      return null;
    }

    // Nothing to do is not nothing to say wrongly: an empty edit would still
    // cost an undo entry in some clients, so it is never sent.
    if (result.value.length > 0) await applyEdit({ changes: { [uri]: result.value } }, p.command);
    return null;
  }

  if (p.command === DWIM_AT_POINT) {
    const [uri, line] = (p.arguments ?? []) as [string, number];
    await runDwim(uri, line);
    return null;
  }

  if (p.command === EXECUTE_CODE_BLOCK) {
    const [uri, line] = (p.arguments ?? []) as [string, number];
    await runCodeBlock(uri, line);
    return null;
  }

  if (p.command === COMPLETE_ALL) {
    // Every open document at once. A code action could never offer this: its
    // range is a cursor selection in a single file.
    const changes: Record<string, TextEdit[]> = {};
    for (const [uri, lines] of documents) {
      const edits = lines
        .map((_, line) =>
          markerAt(uri, line)?.marker === "TODO" ? toggleEdit(uri, line) : undefined,
        )
        .filter((e): e is TextEdit => e !== undefined);
      if (edits.length > 0) changes[uri] = edits;
    }
    if (Object.keys(changes).length > 0) await applyEdit({ changes }, COMPLETE_ALL);
    return null;
  }

  return null;
}

// The result type is given explicitly. Inferred from the handler it collapses
// to whichever shape appears first, and every other `return` then fails to
// typecheck against it.
connection.onRequest<GetRegionReply | InsertReply | InsertFootnoteReply | LinkAtReply | null, void>(
  "workspace/executeCommand",
  // Every command that names a document names it first.
  (p) => inLanguageOf(p.arguments?.[0], () => executeCommand(p)),
);

connection.onRequest("shutdown", () => null);
connection.onNotification("exit", () => {
  bridge.dispose();
  connection.dispose();
});

// However this process ends, the TypeScript server it started ends with it:
// an editor that crashes sends no `exit`.
process.on("exit", () => bridge.dispose());
connection.onClose(() => process.exit(0));

connection.listen();
