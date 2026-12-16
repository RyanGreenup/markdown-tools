// One MDX document, two languages: TypeScript answers inside its imports, tags
// and expressions, Markdown everywhere else, and the client sees one server.
//
// Run against the real TypeScript server, since the whole question is whether
// it accepts a file that exists only in memory and whether its positions come
// back in the right place.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  CompletionItem,
  CompletionList,
  Hover,
  Location,
  WorkspaceEdit,
} from "vscode-languageserver-protocol";
import { currentLanguage } from "../parse/document.ts";
import { startServer, type TestClient } from "../testing/client.ts";

const PAGE = `---
title: Page
---

import { Card } from "./card";

# Page

<Card title="First" count="three" />

Read the [guide](./guide.md#setup), or <Card title="x" href="./guide.md" />.

Total: {missing + 1}
`;

const FILES: Record<string, string> = {
  "tsconfig.json": JSON.stringify({
    compilerOptions: { jsx: "preserve", strict: true, module: "esnext", moduleResolution: "bundler" },
    include: ["src"],
  }),
  "src/card.tsx":
    "export interface CardProps {\n  /** Shown at the top. */\n  title: string;\n  count?: number;\n  href?: string;\n}\nexport function Card(props: CardProps) {\n  return null as any;\n}\n",
  "src/guide.md": "# Guide\n\n## Setup\n\nSteps.\n",
  "src/page.mdx": PAGE,
};

/** The items of a completion answer, whichever of its two shapes it came in. */
const items = (answer: CompletionItem[] | CompletionList | null): CompletionItem[] =>
  answer === null ? [] : Array.isArray(answer) ? answer : answer.items;

let client: TestClient;

// One run is enough, for the reason ../lsp.e2e.test.ts gives.
describe.skipIf(currentLanguage() === "mdx")("TypeScript inside MDX", () => {
  beforeAll(async () => {
    client = await startServer(FILES);
    client.open("src/page.mdx");
    // TypeScript's diagnostics arrive last, after it has started and read the
    // project, so they are the signal that both halves are ready.
    await client.diagnosticsFor("src/page.mdx", (found) => found.some((d) => d.source === "ts"));
  }, 60_000);

  afterAll(() => client.stop());

  it("Reports a type error on the attribute that has it", () => {
    const found = client.diagnostics("src/page.mdx").filter((d) => d.source === "ts");
    const wrong_type = found.find((d) => d.code === 2322);

    // `count="three"` on line 8 of the source, which is where the editor shows it.
    expect(wrong_type?.range.start.line).toBe(8);
    expect(PAGE.split("\n")[8]?.slice(wrong_type?.range.start.character)).toMatch(/^count/);
  });

  it("Reports an unknown name inside an expression", () => {
    const found = client.diagnostics("src/page.mdx").filter((d) => d.source === "ts");

    expect(found.some((d) => JSON.stringify(d.message).includes("missing") && d.range.start.line === 12)).toBe(true);
  });

  it("Says nothing about the wrapper it adds or the prose it removes", () => {
    const lines = PAGE.split("\n").length;

    for (const diagnostic of client.diagnostics("src/page.mdx")) {
      expect(diagnostic.range.end.line).toBeLessThan(lines);
    }
  });

  it("Hovers a component with its type", async () => {
    const found: Hover = await client.connection.sendRequest(
      "textDocument/hover",
      client.at("src/page.mdx", "<Card"),
    );

    expect(JSON.stringify(found.contents)).toContain("CardProps");
    expect(found.range?.start).toEqual({ line: 8, character: 1 });
  });

  it("Goes from a component to where it is defined", async () => {
    const found: Location[] = await client.connection.sendRequest(
      "textDocument/definition",
      client.at("src/page.mdx", "<Card"),
    );

    expect(found.map((location) => location.uri)).toEqual([client.uri("src/card.tsx")]);
  });

  it("Completes the props of a component", async () => {
    const text = PAGE.replace('<Card title="First" count="three" />', "<Card  />");
    client.change("src/page.mdx", text);

    const answer: CompletionList | null = await client.connection.sendRequest(
      "textDocument/completion",
      {
        textDocument: { uri: client.uri("src/page.mdx") },
        position: { line: 8, character: 6 },
      },
    );

    expect(items(answer).map((item) => item.label)).toEqual(
      expect.arrayContaining(["title", "count?", "href?"]),
    );
  });

  it("Completes the props of a tag that is not finished yet", async () => {
    const text = PAGE.replace('<Card title="First" count="three" />', "<Card ti");
    client.change("src/page.mdx", text);

    const answer: CompletionList | null = await client.connection.sendRequest(
      "textDocument/completion",
      {
        textDocument: { uri: client.uri("src/page.mdx") },
        position: { line: 8, character: 8 },
      },
    );

    expect(items(answer).map((item) => item.label)).toContain("title");
  });

  it("Still follows a Markdown link in the same document", async () => {
    client.change("src/page.mdx", PAGE);

    const found: Location[] = await client.connection.sendRequest(
      "textDocument/definition",
      client.at("src/page.mdx", "./guide.md#setup"),
    );

    expect(found).toEqual([
      {
        uri: client.uri("src/guide.md"),
        range: { start: { line: 2, character: 0 }, end: { line: 2, character: 8 } },
      },
    ]);
  });

  it("Follows a link written as an attribute, which sits inside a tag", async () => {
    const found: Location[] = await client.connection.sendRequest(
      "textDocument/definition",
      client.at("src/page.mdx", './guide.md" />'),
    );

    expect(found.map((location) => location.uri)).toEqual([client.uri("src/guide.md")]);
  });

  it("Completes a path in prose, where TypeScript has no say", async () => {
    const text = `${PAGE}\n[more](./gui\n`;
    client.change("src/page.mdx", text);
    const line = text.split("\n").indexOf("[more](./gui");

    const answer: CompletionItem[] = await client.connection.sendRequest("textDocument/completion", {
      textDocument: { uri: client.uri("src/page.mdx") },
      position: { line, character: 12 },
    });

    expect(answer.map((item) => item.label)).toContain("./guide.md");
  });

  it("Renames a prop across the component and the page", async () => {
    client.change("src/page.mdx", PAGE);

    const edit: WorkspaceEdit | null = await client.connection.sendRequest("textDocument/rename", {
      ...client.at("src/page.mdx", 'title="First"'),
      newName: "heading",
    });

    const changes = edit?.changes ?? {};
    const page_edits =
      changes[client.uri("src/page.mdx")] ??
      edit?.documentChanges?.flatMap((change) =>
        "textDocument" in change && change.textDocument.uri === client.uri("src/page.mdx")
          ? change.edits
          : [],
      ) ??
      [];

    // Both uses on the page, each on its own source line, and never the TSX file.
    expect(page_edits.map((one) => one.range.start.line).sort()).toEqual([10, 8]);
    expect(JSON.stringify(edit)).not.toContain(".mdx.tsx");
    expect(JSON.stringify(edit)).toContain("card.tsx");
  });
});
