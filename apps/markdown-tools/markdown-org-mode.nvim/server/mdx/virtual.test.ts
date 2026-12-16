import { describe, expect, it } from "vitest";
import { lineStarts, offsetAt, positionAt } from "../workspace/text.ts";
import { regionsOf } from "./regions.ts";
import { buildVirtual } from "./virtual.ts";

const document = `---
title: Page
---

import { Card } from "./card";
export const answer = 42;

# Title with {answer}

<Card title="First" count={answer}>

Prose with a [link](./other.md) and <b>bold</b>.

</Card>

<Provided />

\`\`\`tsx
<NotATag />
\`\`\`
`;

/** The source text of each region of `text`. */
const spans = (text: string) => regionsOf(text).regions.map((region) => text.slice(region.start, region.end));

/** The character of `code` at a position. */
function character_at(code: string, position: { line: number; character: number }): string {
  return code.charAt(offsetAt(lineStarts(code), position));
}

describe("Finding the JavaScript in a document the parser accepts", () => {
  it("Finds imports, tags and expressions, and nothing in prose or code", () => {
    expect(spans(document)).toEqual([
      'import { Card } from "./card";\nexport const answer = 42;',
      "{answer}",
      '<Card title="First" count={answer}>',
      "<b>",
      "</b>",
      "</Card>",
      "<Provided />",
    ]);
    expect(regionsOf(document).exact).toBe(true);
  });
});

describe("Finding the JavaScript in a document the parser refuses", () => {
  const typing = document.replace("<Provided />", "<Card tit");

  it("Still finds the tag being typed", () => {
    const found = regionsOf(typing);

    expect(found.exact).toBe(false);
    expect(spans(typing)).toContain("<Card tit");
  });

  it("Finds the same regions around it as a parse would", () => {
    expect(spans(typing)).toEqual(spans(document).map((span) => (span === "<Provided />" ? "<Card tit" : span)));
  });

  it("Stops an unfinished tag at the end of its paragraph", () => {
    const text = "<Card title={\n\n# Heading\n\n<Other />\n";

    expect(spans(text)).toEqual(["<Card title={", "<Other />"]);
  });

  it("Ignores a tag inside inline code and an escaped brace", () => {
    const text = "Use `<Card>` and \\{ here.\n\n<Open\n";

    expect(spans(text)).toEqual(["<Open"]);
  });

  it("Does not take a link destination in angle brackets for a tag", () => {
    const text = "[x](<a b.md>)\n\n<Open\n";

    expect(spans(text)).toEqual(["<Open"]);
  });
});

describe("The virtual TSX", () => {
  const virtual = buildVirtual(document);
  const starts = lineStarts(document);

  it("Keeps imports at the top level and puts tags inside a function", () => {
    const lines = virtual.code.split("\n");

    expect(lines[4]).toBe('import { Card } from "./card";');
    expect(virtual.code).toContain("function _MDXContent(props: any) { return <>");
    expect(virtual.code.trimEnd().endsWith("</> }")).toBe(true);
  });

  it("Leaves prose, front matter and code blocks out", () => {
    expect(virtual.code).not.toContain("Prose");
    expect(virtual.code).not.toContain("title: Page");
    expect(virtual.code).not.toContain("NotATag");
  });

  it("Declares a component the page uses but does not import", () => {
    expect(virtual.code).toContain("declare const Provided: any;");
    expect(virtual.code).not.toContain("declare const Card");
  });

  it("Maps every character of every region there and back", () => {
    for (const region of virtual.regions) {
      for (let offset = region.start; offset < region.end; offset++) {
        const source = positionAt(starts, offset);
        const mapped = virtual.toVirtual(source);

        expect(mapped).toBeDefined();
        expect(character_at(virtual.code, mapped!)).toBe(document.charAt(offset));
        expect(virtual.toSource(mapped!)).toEqual(source);
      }
    }
  });

  it("Has no virtual position for prose", () => {
    const prose = positionAt(starts, document.indexOf("Prose"));

    expect(virtual.toVirtual(prose)).toBeUndefined();
  });

  it("Has no source position for the header it adds", () => {
    const header = positionAt(lineStarts(virtual.code), virtual.code.indexOf("function _MDXContent"));

    expect(virtual.toSource(header)).toBeUndefined();
  });

  it("Counts the cursor just after a tag being typed as inside it", () => {
    const typing = "# Title\n\n<Card tit";
    const end = positionAt(lineStarts(typing), typing.length);

    expect(buildVirtual(typing).toVirtual(end)).toBeDefined();
  });

  it("Adds a new import below the front matter", () => {
    expect(virtual.importLine).toBe(3);
    expect(buildVirtual("# No front matter\n").importLine).toBe(0);
  });
});
