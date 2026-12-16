import { describe, expect, it } from "vitest";
import { parseTree } from "./parse/document.ts";
import type { Blockquote } from "mdast";
import {
  isAdmonitionType,
  isCalloutBlockquote,
  markdownAdmonitionInsert,
  markdownAdmonitionInsertEdits,
} from "./markdown-admonition.ts";

// Use the _unsafe API in tests
// https://github.com/supermacro/neverthrow/issues/211#issuecomment-1554742774

const doc = `# Title

Some prose.

- item one
  more of it
- item two

Tail.
`;

/** The innermost blockquote of `md_text`, for the recognition cases below. */
function blockquote(md_text: string): Blockquote {
  const found: Blockquote[] = [];
  const walk = (node: unknown): void => {
    if (typeof node !== "object" || node === null) return;
    const candidate = node as { type?: string; children?: unknown[] };
    if (candidate.type === "blockquote") found.push(node as Blockquote);
    for (const child of candidate.children ?? []) walk(child);
  };
  walk(parseTree(md_text));

  const target = found.at(-1);
  if (target === undefined) throw new Error(`no blockquote in ${JSON.stringify(md_text)}`);
  return target;
}

describe("Recognising a callout", () => {
  it("Accepts the marker whatever its case, fold state or title", () => {
    expect(isCalloutBlockquote(blockquote("> [!NOTE]\n"))).toBe(true);
    expect(isCalloutBlockquote(blockquote("> [!warning]-\n"))).toBe(true);
    expect(isCalloutBlockquote(blockquote("  > [!TIP] With a title\n"))).toBe(true);
  });

  it("Sees through however the quote markers were written", () => {
    // The parser has already stripped them, so these are one case, not three.
    expect(isCalloutBlockquote(blockquote("> > [!IMPORTANT]\n"))).toBe(true);
    expect(isCalloutBlockquote(blockquote(">> [!IMPORTANT]\n"))).toBe(true);
    expect(isCalloutBlockquote(blockquote(">   > [!IMPORTANT]\n"))).toBe(true);
  });

  it("Rejects a quotation and a marker that only looks like one", () => {
    expect(isCalloutBlockquote(blockquote("> just a quote\n"))).toBe(false);
    expect(isCalloutBlockquote(blockquote("> [!weird]stuff\n"))).toBe(false);
    // The marker has to open the quote, not appear somewhere in it.
    expect(isCalloutBlockquote(blockquote("> prose\n> [!NOTE]\n"))).toBe(false);
  });

  it("Accepts any name a callout marker could hold", () => {
    expect(isAdmonitionType("WARNING")).toBe(true);
    // Obsidian's, and anything else a renderer has been taught.
    expect(isAdmonitionType("QUESTION")).toBe(true);
  });

  it("Rejects a name that would not survive being written into the marker", () => {
    expect(isAdmonitionType("NOTE]\n> smuggled")).toBe(false);
    expect(isAdmonitionType("")).toBe(false);
    expect(isAdmonitionType(undefined)).toBe(false);
  });
});

describe("Inserting an admonition at the cursor", () => {
  it("Writes an empty callout above the line the cursor is on", () => {
    const out = markdownAdmonitionInsert({
      md_text: doc,
      start_line: 3,
      type: "NOTE",
    })._unsafeUnwrap();

    // Spelled out rather than written as a template literal, because the body
    // line ends in a space: the cursor lands on it, and `>hello` is not what
    // the next keystroke should produce.
    expect(out).toBe(
      "# Title\n\n> [!NOTE]\n> \n\nSome prose.\n\n- item one\n  more of it\n- item two\n\nTail.\n",
    );
  });

  it("Puts the cursor after the marker on the body line", () => {
    const insertion = markdownAdmonitionInsertEdits({
      md_text: doc,
      start_line: 3,
      type: "TIP",
    })._unsafeUnwrap();

    expect(insertion).toMatchObject({ line: 3, character: 2 });
  });

  it("Adds no separator where the document already has blank lines", () => {
    const out = markdownAdmonitionInsert({
      md_text: "Prose.\n\n\nMore.\n",
      start_line: 3,
      type: "NOTE",
    })._unsafeUnwrap();

    expect(out).toBe("Prose.\n\n> [!NOTE]\n> \n\nMore.\n");
  });

  it("Separates the callout from the paragraph above it", () => {
    const out = markdownAdmonitionInsert({
      md_text: "Prose.\nMore.\n",
      start_line: 2,
      type: "NOTE",
    })._unsafeUnwrap();

    expect(out).toBe("Prose.\n\n> [!NOTE]\n> \n\nMore.\n");
  });

  it("Starts a callout on its own line at the end of a file with no newline", () => {
    const insertion = markdownAdmonitionInsertEdits({
      md_text: "Prose.",
      start_line: 2,
      type: "NOTE",
    })._unsafeUnwrap();
    const out = markdownAdmonitionInsert({
      md_text: "Prose.",
      start_line: 2,
      type: "NOTE",
    })._unsafeUnwrap();

    expect(out).toBe("Prose.\n\n> [!NOTE]\n> ");
    expect(insertion.line).toBe(3);
  });

  it("Refuses a line below the first", () => {
    const result = markdownAdmonitionInsertEdits({ md_text: doc, start_line: 0, type: "NOTE" });
    expect(result._unsafeUnwrapErr()).toMatch(/must be >= 1/);
  });
});

describe("Inserting an admonition into a list item", () => {
  it("Writes it as a child, at the item's content column", () => {
    const out = markdownAdmonitionInsert({
      md_text: doc,
      start_line: 5,
      type: "WARNING",
    })._unsafeUnwrap();

    expect(out).toContain("- item one\n  more of it\n  > [!WARNING]\n  > \n- item two");
  });

  it("Adds no blank line, which would make the list loose", () => {
    const out = markdownAdmonitionInsert({
      md_text: doc,
      start_line: 5,
      type: "WARNING",
    })._unsafeUnwrap();

    expect(out).not.toContain("\n\n  > [!WARNING]");
    expect(out).not.toContain("  > \n\n- item two");
  });

  it("Takes the innermost item's column when they nest", () => {
    const out = markdownAdmonitionInsert({
      md_text: "- outer\n  - inner\n- next\n",
      start_line: 2,
      type: "NOTE",
    })._unsafeUnwrap();

    expect(out).toBe("- outer\n  - inner\n    > [!NOTE]\n    > \n- next\n");
  });

  it("Measures a task item's column from its marker, not its checkbox", () => {
    const out = markdownAdmonitionInsert({
      md_text: "- [ ] a task\n",
      start_line: 1,
      type: "NOTE",
    })._unsafeUnwrap();

    expect(out).toBe("- [ ] a task\n  > [!NOTE]\n  > \n");
  });
});

describe("Wrapping a selection in an admonition", () => {
  it("Quotes every selected line under a marker", () => {
    const out = markdownAdmonitionInsert({
      md_text: doc,
      start_line: 3,
      end_line: 3,
      type: "IMPORTANT",
    })._unsafeUnwrap();

    expect(out).toContain("\n> [!IMPORTANT]\n> Some prose.\n");
  });

  it("Quotes a blank line rather than letting the quote end there", () => {
    const out = markdownAdmonitionInsert({
      md_text: "one\n\ntwo\n",
      start_line: 1,
      end_line: 3,
      type: "NOTE",
    })._unsafeUnwrap();

    expect(out).toBe("> [!NOTE]\n> one\n>\n> two\n");
  });

  it("Keeps the selection's relative indentation", () => {
    const out = markdownAdmonitionInsert({
      md_text: "  outer\n    inner\n",
      start_line: 1,
      end_line: 2,
      type: "NOTE",
    })._unsafeUnwrap();

    expect(out).toBe("  > [!NOTE]\n  > outer\n  >   inner\n");
  });

  it("Leaves a hard line break alone", () => {
    const out = markdownAdmonitionInsert({
      md_text: "one  \ntwo\n",
      start_line: 1,
      end_line: 2,
      type: "NOTE",
    })._unsafeUnwrap();

    expect(out).toBe("> [!NOTE]\n> one  \n> two\n");
  });

  it("Wraps a selection ending at a file with no trailing newline", () => {
    const out = markdownAdmonitionInsert({
      md_text: "one\ntwo",
      start_line: 1,
      end_line: 2,
      type: "NOTE",
    })._unsafeUnwrap();

    expect(out).toBe("> [!NOTE]\n> one\n> two");
  });

  it("Wraps rather than nesting when the cursor is in a list item", () => {
    const out = markdownAdmonitionInsert({
      md_text: doc,
      start_line: 5,
      end_line: 6,
      type: "NOTE",
    })._unsafeUnwrap();

    expect(out).toContain("> [!NOTE]\n> - item one\n>   more of it\n- item two");
  });

  it("Puts the cursor on the first wrapped line", () => {
    const insertion = markdownAdmonitionInsertEdits({
      md_text: doc,
      start_line: 3,
      end_line: 3,
      type: "NOTE",
    })._unsafeUnwrap();

    expect(insertion).toMatchObject({ line: 3, character: "> Some prose.".length });
  });
});
