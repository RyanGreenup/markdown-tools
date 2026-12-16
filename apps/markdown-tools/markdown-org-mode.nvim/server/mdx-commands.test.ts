// The commands on a document that only MDX can read.
//
// Every other suite runs once as Markdown and once as MDX, but on documents
// both languages accept. These carry imports, components and expressions, and
// say the commands still find their heading, table, link and list among them.

import { describe, expect, it } from "vitest";
import { apply_text_edits } from "./markdown-edits.ts";
import { markdownHeadingShiftEdits } from "./markdown-heading.ts";
import { markdownLinkAt } from "./markdown-link.ts";
import { markdownListDemoteEdits } from "./markdown-list.ts";
import { withLanguage } from "./parse/document.ts";
import { markdownRegionGet } from "./markdown-region.ts";
import { markdownTableFormatEdits } from "./markdown-table.ts";

const document = `import { Card } from "./card";

export const answer = 42;

# Guide

<Card title="First">

## Inside a component

See [the docs](./docs.md) for {answer} reasons.

| a | b |
|-|-|
| 1 | 2 |

- one
- two

</Card>

## After

\`\`\`ts
const x = <T,>(value: T) => value;
\`\`\`
`;

/** 1-indexed line of the first line containing `needle`. */
const line_of = (needle: string) => document.split("\n").findIndex((l) => l.includes(needle)) + 1;

const mdx = <T>(run: () => T) => withLanguage("mdx", run);

describe("Commands in a document with JSX", () => {
  it("Demotes a heading that sits inside a component", () => {
    const edits = mdx(() =>
      markdownHeadingShiftEdits({ md_text: document, start_line: line_of("## Inside") }, "demote"),
    );

    const result = apply_text_edits(document, edits._unsafeUnwrap());
    expect(result).toContain("\n### Inside a component\n");
    expect(result).toContain('<Card title="First">');
  });

  it("Demotes a heading and its subtree without touching the imports", () => {
    const edits = mdx(() =>
      markdownHeadingShiftEdits(
        { md_text: document, start_line: line_of("# Guide"), include_subchildren: true },
        "demote",
      ),
    );

    const result = apply_text_edits(document, edits._unsafeUnwrap());
    expect(result).toContain("\n## Guide\n");
    expect(result).toContain("\n### After\n");
    expect(result.startsWith('import { Card } from "./card";\n\nexport const answer = 42;\n')).toBe(
      true,
    );
  });

  it("Finds a link inside a component", () => {
    const line = line_of("the docs");
    const character = document.split("\n")[line - 1]!.indexOf("the docs");

    const found = mdx(() => markdownLinkAt({ md_text: document, start_line: line, character }));

    expect(found._unsafeUnwrap()).toMatchObject({ form: "inline", url: "./docs.md", text: "the docs" });
  });

  it("Formats a table inside a component", async () => {
    const edits = await mdx(() =>
      markdownTableFormatEdits({ md_text: document, start_line: line_of("| a | b |") }),
    );

    const result = apply_text_edits(document, edits._unsafeUnwrap());
    expect(result).toContain("| a   | b   |\n| --- | --- |\n| 1   | 2   |\n");
    expect(result).toContain("</Card>");
  });

  it("Demotes a list item inside a component", () => {
    const edits = mdx(() =>
      markdownListDemoteEdits({ md_text: document, start_line: line_of("- two") }),
    );

    expect(apply_text_edits(document, edits._unsafeUnwrap())).toContain("- one\n  - two\n");
  });

  it("Reads a code block whose body looks like JSX", () => {
    const region = mdx(() =>
      markdownRegionGet({ md_text: document, start_line: line_of("const x"), kind: "auto" }),
    );

    expect(region._unsafeUnwrap().value).toContain("const x = <T,>(value: T) => value;");
  });
});

describe("Commands while a component is half typed", () => {
  const unfinished = document.replace("</Card>", "<Card");

  it("Still demotes a heading", () => {
    const edits = withLanguage("mdx", () =>
      markdownHeadingShiftEdits(
        { md_text: unfinished, start_line: unfinished.split("\n").indexOf("## After") + 1 },
        "demote",
      ),
    );

    expect(apply_text_edits(unfinished, edits._unsafeUnwrap())).toContain("\n### After\n");
  });
});
