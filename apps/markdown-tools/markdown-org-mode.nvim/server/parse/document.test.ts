import { describe, expect, it } from "vitest";
import { languageOf, parseDocument, parseTree, withLanguage } from "./document.ts";

describe("Deciding the language of a document", () => {
  it("Takes an .mdx file as MDX whatever the client calls it", () => {
    expect(languageOf("file:///notes/page.mdx", "markdown")).toBe("mdx");
  });

  it("Takes a compound filetype naming mdx as MDX", () => {
    expect(languageOf("file:///notes/page", "markdown.mdx")).toBe("mdx");
  });

  it("Takes everything else as Markdown", () => {
    expect(languageOf("file:///notes/page.md", "markdown")).toBe("markdown");
    expect(languageOf("file:///notes/page.Rmd", "rmd")).toBe("markdown");
  });

  it("Ignores a query and a fragment after the path", () => {
    expect(languageOf("file:///notes/page.mdx?raw#top")).toBe("mdx");
    expect(languageOf("file:///notes/page.md#x.mdx")).toBe("markdown");
  });
});

describe("Parsing MDX", () => {
  const mdx = 'import { Card } from "./card";\n\n# Title\n\n<Card title="x">\n\nBody with {1 + 1}.\n\n</Card>\n';

  it("Reads imports, components and expressions as their own nodes", () => {
    const parsed = parseDocument(mdx, "mdx");

    expect(parsed.errors).toEqual([]);
    expect(parsed.tree.children.map((child) => child.type)).toEqual([
      "mdxjsEsm",
      "heading",
      "mdxJsxFlowElement",
    ]);
  });

  it("Reads the same text as plain Markdown when asked to", () => {
    const types = parseTree(mdx, "markdown").children.map((child) => child.type);

    expect(types).not.toContain("mdxjsEsm");
    expect(types).toContain("heading");
  });

  it("Follows the language named around the call", () => {
    const types = withLanguage("mdx", () => parseTree(mdx).children.map((child) => child.type));

    expect(types).toContain("mdxjsEsm");
  });
});

describe("Parsing MDX that is not finished", () => {
  const unfinished = "# Title\n\n<Card\n\nBody.\n";

  it("Still returns a tree, so commands keep working while a tag is typed", () => {
    const parsed = parseDocument(unfinished, "mdx");

    expect(parsed.tree.children[0]?.type).toBe("heading");
  });

  it("Reports where the parser gave up", () => {
    const [error] = parseDocument(unfinished, "mdx").errors;

    expect(error?.line).toBeGreaterThanOrEqual(3);
    expect(error?.column).toBeGreaterThanOrEqual(1);
    expect(error?.message).not.toMatch(/^\d+:\d+/);
  });

  it("Reports nothing for the same text read as Markdown", () => {
    expect(parseDocument(unfinished, "markdown").errors).toEqual([]);
  });
});
