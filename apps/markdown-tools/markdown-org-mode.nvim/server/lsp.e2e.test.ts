// The server as a client meets it: started as a process, spoken to over stdio,
// and pointed at a real folder of files.
//
// The feature modules are tested on their own next to each one. What only this
// can show is that they are registered, advertised and fed: that a file on
// disk the editor never opened is still found, and that an edit in the editor
// is seen by the next request.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  CompletionItem,
  DocumentSymbol,
  Hover,
  Location,
  WorkspaceEdit,
} from "vscode-languageserver-protocol";
import { currentLanguage } from "./parse/document.ts";
import { startServer, type TestClient } from "./testing/client.ts";

const FILES: Record<string, string> = {
  "index.md":
    "# Home\n\nSee [the guide](guide/intro.md#setup) and ![cat](img/cat.png).\n\n[gone](missing.md)\n",
  "guide/intro.md": "# Intro\n\n## Setup\n\nSteps.\n\n## Usage\n\nMore.\n",
  "guide/page.mdx":
    'import Card from "../ui/card";\n\n# Page\n\n<Card href="./intro.md">\n\nBack to [home](../index.md).\n\n</Card>\n',
  "ui/card.tsx": "export default function Card() { return null; }\n",
  "img/cat.png": "",
};

let client: TestClient;

// One run is enough: the language of each document comes from what the client
// says it is, not from which test project is running.
describe.skipIf(currentLanguage() === "mdx")("The server, over stdio", () => {
  beforeAll(async () => {
    // Without TypeScript: these cases are about links, and a second server
    // starting up beside this one would only slow them.
    client = await startServer(FILES, { typescript: { enabled: false } });
    client.open("index.md");
    // The link to a missing file is reported from the first parse. The image
    // stops being reported once the scan has found it on disk, so waiting for
    // exactly one broken link is waiting for the scan.
    await client.diagnosticsFor(
      "index.md",
      (found) => found.filter((d) => d.code === "broken-link").length === 1,
    );
  });

  afterAll(() => client.stop());

  it("Advertises the features it answers", () => {
    expect(client.initialized.capabilities).toMatchObject({
      definitionProvider: true,
      referencesProvider: true,
      hoverProvider: true,
      documentSymbolProvider: true,
      renameProvider: { prepareProvider: true },
    });
    expect(client.initialized.capabilities.workspace?.fileOperations?.willRename).toBeDefined();
  });

  it("Reports a link to a file that is not there, and only that one", () => {
    const found = client.diagnostics("index.md");

    expect(found.filter((d) => d.code === "broken-link").map((d) => d.message)).toEqual([
      'No file at "missing.md"',
    ]);
  });

  it("Goes from a link to the heading it names, in a file never opened", async () => {
    const found: Location[] = await client.connection.sendRequest(
      "textDocument/definition",
      client.at("index.md", "guide/intro.md"),
    );

    expect(found).toEqual([
      {
        uri: client.uri("guide/intro.md"),
        range: { start: { line: 2, character: 0 }, end: { line: 2, character: 8 } },
      },
    ]);
  });

  it("Finds what links to a document, across Markdown and MDX", async () => {
    client.open("guide/intro.md");
    const found: Location[] = await client.connection.sendRequest("textDocument/references", {
      ...client.at("guide/intro.md", "# Intro"),
      context: { includeDeclaration: false },
    });

    expect(found.map((location) => location.uri).sort()).toEqual(
      [client.uri("guide/page.mdx"), client.uri("index.md")].sort(),
    );
  });

  it("Shows the linked section on hover", async () => {
    const found: Hover = await client.connection.sendRequest(
      "textDocument/hover",
      client.at("index.md", "guide/intro.md"),
    );

    expect(JSON.stringify(found.contents)).toContain("## Setup");
    expect(JSON.stringify(found.contents)).not.toContain("## Usage");
  });

  it("Completes a path being typed, and the headings after its #", async () => {
    const text = "# Draft\n\n[x](gui\n\n[y](guide/intro.md#\n";
    client.open("draft.md", text);

    const paths: CompletionItem[] = await client.connection.sendRequest("textDocument/completion", {
      textDocument: { uri: client.uri("draft.md") },
      position: { line: 2, character: 7 },
    });
    const headings: CompletionItem[] = await client.connection.sendRequest("textDocument/completion", {
      textDocument: { uri: client.uri("draft.md") },
      position: { line: 4, character: 19 },
    });

    expect(paths.map((item) => item.label)).toContain("guide/intro.md");
    expect(headings.map((item) => item.textEdit?.newText)).toEqual(["intro", "setup", "usage"]);
  });

  it("Outlines a document by its headings", async () => {
    const found: DocumentSymbol[] = await client.connection.sendRequest("textDocument/documentSymbol", {
      textDocument: { uri: client.uri("guide/intro.md") },
    });

    expect(found.map((symbol) => symbol.name)).toEqual(["Intro"]);
    expect(found[0]?.children?.map((symbol) => symbol.name)).toEqual(["Setup", "Usage"]);
  });

  it("Renames a heading along with the links that name it", async () => {
    const edit: WorkspaceEdit = await client.connection.sendRequest("textDocument/rename", {
      ...client.at("guide/intro.md", "Setup"),
      newName: "Getting Started",
    });

    expect(edit.changes?.[client.uri("guide/intro.md")]?.[0]?.newText).toBe("Getting Started");
    expect(edit.changes?.[client.uri("index.md")]?.[0]?.newText).toBe("getting-started");
  });

  it("Answers a file move with the edits that keep links true", async () => {
    const edit: WorkspaceEdit | null = await client.connection.sendRequest("workspace/willRenameFiles", {
      files: [{ oldUri: client.uri("guide/intro.md"), newUri: client.uri("start.md") }],
    });

    expect(edit?.changes?.[client.uri("index.md")]?.map((e) => e.newText)).toEqual(["start.md#setup"]);
    expect(edit?.changes?.[client.uri("guide/page.mdx")]?.map((e) => e.newText)).toEqual(["../start.md"]);
  });

  it("Updates links out of a moved folder, imports included", async () => {
    const edit: WorkspaceEdit | null = await client.connection.sendRequest("workspace/willRenameFiles", {
      files: [{ oldUri: client.uri("guide"), newUri: client.uri("docs/deep/guide") }],
    });

    expect(edit?.changes?.[client.uri("guide/page.mdx")]?.map((e) => e.newText).sort()).toEqual([
      "../../../index.md",
      "../../../ui/card",
    ]);
    expect(edit?.changes?.[client.uri("index.md")]?.map((e) => e.newText)).toEqual([
      "docs/deep/guide/intro.md#setup",
    ]);
  });

  it("Sees an edit made in the editor on the next request", async () => {
    const edited = "# Home\n\nNow to [usage](guide/intro.md#usage).\n";
    client.change("index.md", edited);

    const found: Location[] = await client.connection.sendRequest(
      "textDocument/definition",
      client.at("index.md", "guide/intro.md", edited),
    );

    expect(found[0]?.range.start.line).toBe(6);
  });

  // Last, because it changes what links in this workspace mean.
  describe("in a site whose routes the editor has mapped", () => {
    const text = "# Home\n\nSee [setup](/docs/intro#setup), ![cat](/cat.png) and [gone](/docs/nowhere).\n";

    beforeAll(async () => {
      await client.connection.sendNotification("markdownOrgMode/site", {
        root: client.uri("").replace(/^file:\/\//, "").replace(/\/$/, ""),
        base: "/",
        routes: [
          { file: "guide/intro.md", path: "/docs/intro" },
          { file: "guide/page.mdx", path: "/docs/page" },
        ],
        assets: [{ dir: "img", prefix: "/" }],
      });
      client.change("index.md", text);
      // The page and the image resolve as routes; only the last link is broken.
      await client.diagnosticsFor(
        "index.md",
        (found) =>
          found.filter((d) => d.code === "broken-link").length === 1 &&
          found.every((d) => d.code !== "missing-anchor"),
      );
    });

    it("Follows a route to the heading of the file that serves it", async () => {
      const found: Location[] = await client.connection.sendRequest(
        "textDocument/definition",
        client.at("index.md", "/docs/intro#setup", text),
      );

      expect(found).toEqual([
        {
          uri: client.uri("guide/intro.md"),
          range: { start: { line: 2, character: 0 }, end: { line: 2, character: 8 } },
        },
      ]);
    });

    it("Reports only the route that leads nowhere", () => {
      const broken = client.diagnostics("index.md").filter((d) => d.code === "broken-link");

      const line = text.split("\n")[2] ?? "";
      expect(broken.map((d) => d.range.start)).toEqual([
        { line: 2, character: line.indexOf("/docs/nowhere") },
      ]);
    });

    it("Completes routes after a slash, for pages and for assets", async () => {
      const typed = "# Home\n\n[x](/\n";
      client.change("index.md", typed);

      const found: CompletionItem[] = await client.connection.sendRequest("textDocument/completion", {
        textDocument: { uri: client.uri("index.md") },
        position: { line: 2, character: 5 },
      });

      expect(found.map((item) => item.label)).toEqual(
        expect.arrayContaining(["/docs/intro", "/docs/page", "/cat.png"]),
      );
    });

    it("Rewrites a route when the file that serves it moves", async () => {
      client.change("index.md", text);

      const edit: WorkspaceEdit | null = await client.connection.sendRequest("workspace/willRenameFiles", {
        files: [{ oldUri: client.uri("guide/intro.md"), newUri: client.uri("guide/start.md") }],
      });

      const edits = edit?.changes?.[client.uri("index.md")] ?? [];
      expect(edits.map((one) => one.newText)).toEqual(["/docs/start#setup"]);
    });

    it("Asks the editor to map the site again when a file comes or goes", async () => {
      const asked = new Promise<{ roots: string[] }>((resolve) => {
        client.connection.onNotification("markdownOrgMode/refreshSites", resolve);
      });
      void client.connection.sendNotification("workspace/didCreateFiles", {
        files: [{ uri: client.uri("guide/new.md") }],
      });

      expect((await asked).roots).toHaveLength(1);
    });
  });
});

