import { describe, expect, it } from "vitest";
import { extractDocument, type LinkInfo } from "./extract.ts";

const markdown = `# Head {#custom}

## Hello, World!

[[Some Page#Sec|alias]] [[img.png]] ![alt](a%20b.png "t") [x](<a b.md#h>) [r][lab] foot[^1] <https://e.com>

[lab]: ./c.md "T"

[^1]: note

<img src="./i.png">

## Hello, World!
`;

const info = extractDocument(markdown, "markdown");

/** The link whose destination is `destination`, with what its spans cover. */
function link(destination: string, links: LinkInfo[] = info.links, text = markdown) {
  const found = links.find((candidate) => candidate.destination === destination);
  if (found === undefined) throw new Error(`no link to ${destination}`);
  return { ...found, covered: text.slice(found.dest.start, found.dest.end) };
}

describe("Headings", () => {
  it("Uses an explicit id as the anchor", () => {
    expect(info.headings[0]).toMatchObject({ text: "Head", slug: "custom", depth: 1 });
  });

  it("Derives an anchor the way GitHub does", () => {
    expect(info.headings[1]?.slug).toBe("hello-world");
  });

  it("Numbers a repeated heading", () => {
    expect(info.headings[2]?.slug).toBe("hello-world-1");
  });

  it("Ends a section at the next heading that is no deeper", () => {
    expect(info.headings[1]?.section_end).toBe(info.headings[2]?.span.start);
    expect(info.headings[0]?.section_end).toBe(markdown.length);
  });

  it("Knows where the heading's words are", () => {
    const { text_span } = info.headings[1]!;
    expect(markdown.slice(text_span.start, text_span.end)).toBe("Hello, World!");
  });
});

describe("Links", () => {
  it.each([
    ["Some Page#Sec", "wiki"],
    ["img.png", "wiki"],
    ["a%20b.png", "image"],
    ["a b.md#h", "inline"],
    ["https://e.com", "autolink"],
    ["./c.md", "definition"],
    ["./i.png", "attribute"],
  ])("Finds %s as a %s link, with a span covering exactly its destination", (destination, kind) => {
    const found = link(destination);

    expect(found.kind).toBe(kind);
    expect(found.covered).toBe(destination);
  });

  it("Reads a destination with balanced parentheses whole", () => {
    const text = "[w](https://en.wikipedia.org/wiki/Foo_(bar))\n";
    const found = extractDocument(text, "markdown").links[0];

    expect(found?.destination).toBe("https://en.wikipedia.org/wiki/Foo_(bar)");
  });

  it("Is not misled by brackets in the link text", () => {
    const text = "[a [nested] \\] b](target.md)\n";
    const found = extractDocument(text, "markdown").links[0];

    expect(found?.destination).toBe("target.md");
  });
});

describe("Labels", () => {
  it("Finds a definition and the reference that uses it", () => {
    const [definition] = info.definitions;
    const [reference] = info.references;

    expect(definition?.identifier).toBe("lab");
    expect(markdown.slice(definition!.label_span.start, definition!.label_span.end)).toBe("lab");
    expect(markdown.slice(reference!.label_span.start, reference!.label_span.end)).toBe("lab");
  });

  it("Finds a footnote and its definition", () => {
    const [definition] = info.footnote_definitions;
    const [reference] = info.footnote_references;

    expect(markdown.slice(definition!.label_span.start, definition!.label_span.end)).toBe("1");
    expect(markdown.slice(reference!.label_span.start, reference!.label_span.end)).toBe("1");
  });

  it("Finds the label of a shortcut reference", () => {
    const text = "See [lab].\n\n[lab]: x.md\n";
    const [reference] = extractDocument(text, "markdown").references;

    expect(text.slice(reference!.label_span.start, reference!.label_span.end)).toBe("lab");
  });
});

describe("MDX", () => {
  const mdx = `import X from "./x";
export { y } from '../y.ts';

<Card href="./a.md" n={1}>

[in](b.mdx)

</Card>

text <a href="c.md">c</a>
`;
  const parsed = extractDocument(mdx, "mdx");

  it.each([
    ["./x", "import"],
    ["../y.ts", "import"],
    ["./a.md", "attribute"],
    ["b.mdx", "inline"],
    ["c.md", "attribute"],
  ])("Finds %s as a %s link", (destination, kind) => {
    const found = link(destination, parsed.links, mdx);

    expect(found.kind).toBe(kind);
    expect(found.covered).toBe(destination);
  });

  it("Offers a component spanning lines as a fold", () => {
    expect(parsed.folds).toHaveLength(1);
    expect(parsed.folds[0]?.kind).toBe("jsx");
  });

  it("Reports what the parser refused and still finds the links", () => {
    const broken = extractDocument("[a](a.md)\n\n<Card\n", "mdx");

    expect(broken.errors).toHaveLength(1);
    expect(broken.links[0]?.destination).toBe("a.md");
  });
});
