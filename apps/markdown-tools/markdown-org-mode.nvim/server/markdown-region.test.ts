import { describe, expect, it } from "vitest";
import { markdownRegionGet, markdownRegionSet } from "./markdown-region.ts";

// Use the _unsafe API in tests
// https://github.com/supermacro/neverthrow/issues/211#issuecomment-1554742774

const doc = `# Title

Intro prose.

## Section

- parent item
  continued here
  - child a
    - grandchild
  - child b
- lonely

### Sub

Under the sub.

## Next

Elsewhere.
`;

describe("Reading a list item's children", () => {
  it("Returns the children dedented, without the item's own text", () => {
    const region = markdownRegionGet({ md_text: doc, start_line: 7, kind: "list" })._unsafeUnwrap();

    expect(region).toMatchObject({
      kind: "list",
      value: "- child a\n  - grandchild\n- child b",
      indent: 2,
      lang: null,
      anchor_line: 6,
    });
  });

  it("Finds the item from a continuation line rather than its bullet", () => {
    const region = markdownRegionGet({ md_text: doc, start_line: 8, kind: "list" })._unsafeUnwrap();
    expect(region.anchor_line).toBe(6);
  });

  it("Takes the innermost item when they nest", () => {
    const region = markdownRegionGet({ md_text: doc, start_line: 9, kind: "list" })._unsafeUnwrap();

    expect(region).toMatchObject({ value: "- grandchild", anchor_line: 8 });
  });

  it("Gives an empty region for an item with no children", () => {
    const region = markdownRegionGet({ md_text: doc, start_line: 12, kind: "list" })._unsafeUnwrap();

    expect(region.value).toBe("");
    expect(region.start_line).toBe(region.end_line);
  });

  it("Measures a task item's indent from its marker, not its checkbox", () => {
    const tasks = "- [ ] a task\n  - detail\n";
    const region = markdownRegionGet({
      md_text: tasks,
      start_line: 1,
      kind: "list",
    })._unsafeUnwrap();

    expect(region).toMatchObject({ value: "- detail", indent: 2 });
  });

  it("Refuses a line outside any list", () => {
    const result = markdownRegionGet({ md_text: doc, start_line: 3, kind: "list" });
    expect(result._unsafeUnwrapErr()).toMatch(/not in a list item/);
  });
});

describe("Writing a list item's children", () => {
  it("Replaces them at the item's content column", () => {
    const out = markdownRegionSet({
      md_text: doc,
      start_line: 7,
      kind: "list",
      new_text: "- only child",
    })._unsafeUnwrap();

    expect(out).toContain("- parent item\n  continued here\n  - only child\n- lonely");
  });

  it("Round-trips what it read", () => {
    const region = markdownRegionGet({ md_text: doc, start_line: 7, kind: "list" })._unsafeUnwrap();
    const out = markdownRegionSet({
      md_text: doc,
      start_line: 7,
      kind: "list",
      new_text: region.value,
    })._unsafeUnwrap();

    expect(out).toBe(doc);
  });

  it("Inserts under an item that had no children", () => {
    const out = markdownRegionSet({
      md_text: doc,
      start_line: 12,
      kind: "list",
      new_text: "- a new child",
    })._unsafeUnwrap();

    expect(out).toContain("- lonely\n  - a new child\n");
  });

  it("Deletes them when given nothing", () => {
    const out = markdownRegionSet({
      md_text: doc,
      start_line: 7,
      kind: "list",
      new_text: "",
    })._unsafeUnwrap();

    expect(out).toContain("- parent item\n  continued here\n- lonely");
  });
});

describe("Reading a section", () => {
  it("Returns the contents below the heading, sub-sections included", () => {
    const region = markdownRegionGet({
      md_text: doc,
      start_line: 5,
      kind: "heading",
    })._unsafeUnwrap();

    expect(region.kind).toBe("heading");
    expect(region.anchor_line).toBe(4);
    expect(region.value).toContain("- parent item");
    expect(region.value).toContain("### Sub");
    expect(region.value).toContain("Under the sub.");
    expect(region.value).not.toContain("## Next");
    expect(region.value).not.toContain("## Section");
  });

  it("Stops at the next heading of the same depth", () => {
    const region = markdownRegionGet({
      md_text: doc,
      start_line: 14,
      kind: "heading",
    })._unsafeUnwrap();

    expect(region.value).toBe("\nUnder the sub.\n");
  });

  it("Walks up to the heading above the cursor", () => {
    const region = markdownRegionGet({
      md_text: doc,
      start_line: 16,
      kind: "heading",
    })._unsafeUnwrap();

    expect(region.anchor_line).toBe(13);
  });

  it("Runs to the end of the document for the last section", () => {
    const region = markdownRegionGet({
      md_text: doc,
      start_line: 18,
      kind: "heading",
    })._unsafeUnwrap();

    expect(region.value).toBe("\nElsewhere.\n");
  });

  it("Reads a section whose heading is the last line", () => {
    const region = markdownRegionGet({
      md_text: "# Title\n\n## Last",
      start_line: 3,
      kind: "heading",
    })._unsafeUnwrap();

    expect(region.value).toBe("");
  });

  it("Refuses a line above every heading", () => {
    const result = markdownRegionGet({
      md_text: "no headings here\n",
      start_line: 1,
      kind: "heading",
    });
    expect(result._unsafeUnwrapErr()).toMatch(/No heading found/);
  });
});

describe("Writing a section", () => {
  it("Replaces the contents and leaves the heading alone", () => {
    const out = markdownRegionSet({
      md_text: doc,
      start_line: 14,
      kind: "heading",
      new_text: "Rewritten.",
    })._unsafeUnwrap();

    // The blank lines that framed the body were part of the region, so a
    // one-line replacement is one line.
    expect(out).toContain("### Sub\nRewritten.\n## Next");
  });

  it("Round-trips what it read", () => {
    const region = markdownRegionGet({
      md_text: doc,
      start_line: 5,
      kind: "heading",
    })._unsafeUnwrap();
    const out = markdownRegionSet({
      md_text: doc,
      start_line: 5,
      kind: "heading",
      new_text: region.value,
    })._unsafeUnwrap();

    expect(out).toBe(doc);
  });

  it("Starts a body on its own line under a heading that ends the file", () => {
    const out = markdownRegionSet({
      md_text: "# Title\n\n## Last",
      start_line: 3,
      kind: "heading",
      new_text: "Body.",
    })._unsafeUnwrap();

    expect(out).toBe("# Title\n\n## Last\nBody.\n");
  });
});

describe("Reading a code block", () => {
  const fenced = "## Section\n\n```python\nx = 1\n```\n";

  it("Reports the body and its language", () => {
    const region = markdownRegionGet({
      md_text: fenced,
      start_line: 4,
      kind: "code",
    })._unsafeUnwrap();

    expect(region).toMatchObject({ kind: "code", value: "x = 1", lang: "python", anchor_line: 2 });
  });

  it("Writes the body back through the code block rules", () => {
    const out = markdownRegionSet({
      md_text: fenced,
      start_line: 3,
      kind: "code",
      new_text: "```\nnested\n```",
    })._unsafeUnwrap();

    // The fence grew so the body's own fence cannot close the block early.
    expect(out).toBe("## Section\n\n````python\n```\nnested\n```\n````\n");
  });
});

// Line 3 opens the callout, 5 is its blank line, 11 is the one nested in a
// list item, and 14 is a quotation that is not an admonition at all.
const callouts = `# Title

> [!NOTE]
> First line.
>
> Second paragraph.

Outside.

- item
  > [!TIP]
  > nested in a list

> quoted, not a callout
`;

describe("Reading an admonition", () => {
  it("Returns the body unquoted, without the marker line", () => {
    const region = markdownRegionGet({
      md_text: callouts,
      start_line: 4,
      kind: "admonition",
    })._unsafeUnwrap();

    expect(region).toMatchObject({
      kind: "admonition",
      value: "First line.\n\nSecond paragraph.",
      indent: 0,
      quote: 1,
      lang: null,
      start_line: 3,
      end_line: 6,
      anchor_line: 2,
    });
  });

  it("Finds the admonition from its marker line", () => {
    const region = markdownRegionGet({
      md_text: callouts,
      start_line: 3,
      kind: "admonition",
    })._unsafeUnwrap();

    expect(region.anchor_line).toBe(2);
  });

  it("Reports the indent and quote depth of one inside a list item", () => {
    const region = markdownRegionGet({
      md_text: callouts,
      start_line: 12,
      kind: "admonition",
    })._unsafeUnwrap();

    expect(region).toMatchObject({
      value: "nested in a list",
      indent: 2,
      quote: 1,
      anchor_line: 10,
    });
  });

  it("Counts a nested callout's markers", () => {
    const region = markdownRegionGet({
      md_text: "> [!NOTE]\n> > [!TIP]\n> > inner\n",
      start_line: 3,
      kind: "admonition",
    })._unsafeUnwrap();

    expect(region).toMatchObject({ value: "inner", quote: 2, anchor_line: 1 });
  });

  it("Refuses a blockquote that is only a quotation", () => {
    const result = markdownRegionGet({ md_text: callouts, start_line: 14, kind: "admonition" });
    expect(result._unsafeUnwrapErr()).toMatch(/not in an admonition/);
  });

  it("Refuses a line outside every blockquote", () => {
    const result = markdownRegionGet({ md_text: callouts, start_line: 8, kind: "admonition" });
    expect(result._unsafeUnwrapErr()).toMatch(/not in an admonition/);
  });
});

describe("Writing an admonition", () => {
  it("Requotes the body and leaves the marker alone", () => {
    const out = markdownRegionSet({
      md_text: callouts,
      start_line: 4,
      kind: "admonition",
      new_text: "Rewritten.",
    })._unsafeUnwrap();

    expect(out).toContain("> [!NOTE]\n> Rewritten.\n\nOutside.");
  });

  it("Round-trips what it read", () => {
    const region = markdownRegionGet({
      md_text: callouts,
      start_line: 4,
      kind: "admonition",
    })._unsafeUnwrap();
    const out = markdownRegionSet({
      md_text: callouts,
      start_line: 4,
      kind: "admonition",
      new_text: region.value,
    })._unsafeUnwrap();

    expect(out).toBe(callouts);
  });

  it("Quotes a blank line rather than letting the callout end there", () => {
    const out = markdownRegionSet({
      md_text: callouts,
      start_line: 4,
      kind: "admonition",
      new_text: "one\n\ntwo",
    })._unsafeUnwrap();

    expect(out).toContain("> [!NOTE]\n> one\n>\n> two\n");
  });

  it("Keeps the indent and depth of a nested one", () => {
    const out = markdownRegionSet({
      md_text: callouts,
      start_line: 12,
      kind: "admonition",
      new_text: "rewritten",
    })._unsafeUnwrap();

    expect(out).toContain("- item\n  > [!TIP]\n  > rewritten\n");
  });

  it("Empties the body without touching the marker", () => {
    const out = markdownRegionSet({
      md_text: callouts,
      start_line: 4,
      kind: "admonition",
      new_text: "",
    })._unsafeUnwrap();

    expect(out).toContain("> [!NOTE]\n\nOutside.");
  });
});

// Line 4 is the body of the plain block, 10 the body of the one under a
// bullet, 15 the body of the one inside a callout.
const maths = `# Title

$$
E = mc^2
$$

- item

  $$
  a = b
  $$

> [!NOTE]
> $$
> x = 1
> $$
`;

describe("Reading a math block", () => {
  it("Reports the body as latex, without the delimiters", () => {
    const region = markdownRegionGet({
      md_text: maths,
      start_line: 4,
      kind: "math",
    })._unsafeUnwrap();

    expect(region).toMatchObject({
      kind: "math",
      value: "E = mc^2",
      lang: "latex",
      indent: 0,
      quote: 0,
      anchor_line: 2,
    });
  });

  it("Finds the block from its opening delimiter", () => {
    const region = markdownRegionGet({
      md_text: maths,
      start_line: 3,
      kind: "math",
    })._unsafeUnwrap();

    expect(region.value).toBe("E = mc^2");
  });

  it("Dedents one written under a bullet", () => {
    const region = markdownRegionGet({
      md_text: maths,
      start_line: 10,
      kind: "math",
    })._unsafeUnwrap();

    expect(region).toMatchObject({ value: "a = b", indent: 2, quote: 0, anchor_line: 8 });
  });

  it("Unquotes one written inside a callout", () => {
    const region = markdownRegionGet({
      md_text: maths,
      start_line: 15,
      kind: "math",
    })._unsafeUnwrap();

    expect(region).toMatchObject({ value: "x = 1", indent: 0, quote: 1, anchor_line: 13 });
  });

  it("Reads a block left unclosed at the end of the file", () => {
    const region = markdownRegionGet({
      md_text: "$$\na = b\n",
      start_line: 2,
      kind: "math",
    })._unsafeUnwrap();

    expect(region).toMatchObject({ value: "a = b", start_line: 1, end_line: 2 });
  });

  it("Gives an empty region for a block with nothing in it", () => {
    const region = markdownRegionGet({
      md_text: "$$\n$$\n",
      start_line: 1,
      kind: "math",
    })._unsafeUnwrap();

    expect(region.value).toBe("");
    expect(region.start_line).toBe(region.end_line);
  });

  it("Does not take a one-line $$x$$, which is inline math", () => {
    const result = markdownRegionGet({
      md_text: "before\n\n$$a = b$$\n\nafter\n",
      start_line: 3,
      kind: "math",
    });

    expect(result._unsafeUnwrapErr()).toMatch(/Line 3 is not in a math block/);
  });

  it("Refuses a line outside any math block", () => {
    const result = markdownRegionGet({ md_text: maths, start_line: 1, kind: "math" });
    expect(result._unsafeUnwrapErr()).toMatch(/Line 1 is not in a math block/);
  });
});

const notes = `Prose with a note[^one] and another[^two].

[^one]:
    The first note.

    With a second paragraph.

[^two]:
      Indented six, as this document was already written.

Trailing prose.
`;

describe("Reading a footnote", () => {
  it("Returns the body dedented, without the label", () => {
    const region = markdownRegionGet({
      md_text: notes,
      start_line: 3,
      kind: "footnote",
    })._unsafeUnwrap();

    expect(region).toMatchObject({
      kind: "footnote",
      value: "The first note.\n\nWith a second paragraph.",
      indent: 4,
      quote: 0,
      lang: null,
      anchor_line: 2,
    });
  });

  it("Finds the definition from a line inside its body", () => {
    const region = markdownRegionGet({
      md_text: notes,
      start_line: 6,
      kind: "footnote",
    })._unsafeUnwrap();

    expect(region.anchor_line).toBe(2);
  });

  it("Takes the indent the document already uses, not the one it would write", () => {
    const region = markdownRegionGet({
      md_text: notes,
      start_line: 9,
      kind: "footnote",
    })._unsafeUnwrap();

    expect(region).toMatchObject({
      value: "Indented six, as this document was already written.",
      indent: 6,
      anchor_line: 7,
    });
  });

  it("Gives an empty region for a definition with nothing under it", () => {
    const region = markdownRegionGet({
      md_text: "text[^k]\n\n[^k]:\n",
      start_line: 3,
      kind: "footnote",
    })._unsafeUnwrap();

    expect(region.value).toBe("");
    expect(region.start_line).toBe(region.end_line);
  });

  it("Refuses a line outside any definition", () => {
    const result = markdownRegionGet({ md_text: notes, start_line: 1, kind: "footnote" });
    expect(result._unsafeUnwrapErr()).toMatch(/Line 1 is not in a footnote definition/);
  });
});

describe("Writing a footnote", () => {
  it("Replaces the body and leaves the label alone", () => {
    const out = markdownRegionSet({
      md_text: notes,
      start_line: 3,
      kind: "footnote",
      new_text: "Rewritten.",
    })._unsafeUnwrap();

    expect(out).toContain("[^one]:\n    Rewritten.\n\n[^two]:");
  });

  it("Round-trips what it read", () => {
    const region = markdownRegionGet({
      md_text: notes,
      start_line: 3,
      kind: "footnote",
    })._unsafeUnwrap();
    const out = markdownRegionSet({
      md_text: notes,
      start_line: 3,
      kind: "footnote",
      new_text: region.value,
    })._unsafeUnwrap();

    expect(out).toBe(notes);
  });

  it("Round-trips one the document indented its own way", () => {
    const region = markdownRegionGet({
      md_text: notes,
      start_line: 9,
      kind: "footnote",
    })._unsafeUnwrap();
    const out = markdownRegionSet({
      md_text: notes,
      start_line: 9,
      kind: "footnote",
      new_text: region.value,
    })._unsafeUnwrap();

    expect(out).toBe(notes);
  });

  it("Writes a body into a definition that had none", () => {
    const out = markdownRegionSet({
      md_text: "text[^k]\n\n[^k]:\n",
      start_line: 3,
      kind: "footnote",
      new_text: "Now it says something.",
    })._unsafeUnwrap();

    expect(out).toBe("text[^k]\n\n[^k]:\n    Now it says something.\n");
  });

  it("Keeps a blank line between two paragraphs inside the definition", () => {
    const out = markdownRegionSet({
      md_text: notes,
      start_line: 3,
      kind: "footnote",
      new_text: "One.\n\nTwo.",
    })._unsafeUnwrap();

    expect(out).toContain("[^one]:\n    One.\n\n    Two.\n");
  });
});

describe("Writing a math block", () => {
  it("Replaces the body and leaves the delimiters alone", () => {
    const out = markdownRegionSet({
      md_text: maths,
      start_line: 4,
      kind: "math",
      new_text: "a^2 + b^2 = c^2",
    })._unsafeUnwrap();

    expect(out).toContain("$$\na^2 + b^2 = c^2\n$$\n");
  });

  it("Round-trips what it read", () => {
    const region = markdownRegionGet({
      md_text: maths,
      start_line: 4,
      kind: "math",
    })._unsafeUnwrap();
    const out = markdownRegionSet({
      md_text: maths,
      start_line: 4,
      kind: "math",
      new_text: region.value,
    })._unsafeUnwrap();

    expect(out).toBe(maths);
  });

  it("Round-trips one nested in a callout, markers and all", () => {
    const region = markdownRegionGet({
      md_text: maths,
      start_line: 15,
      kind: "math",
    })._unsafeUnwrap();
    const out = markdownRegionSet({
      md_text: maths,
      start_line: 15,
      kind: "math",
      new_text: region.value,
    })._unsafeUnwrap();

    expect(out).toBe(maths);
  });

  it("Reindents a body written under a bullet", () => {
    const out = markdownRegionSet({
      md_text: maths,
      start_line: 10,
      kind: "math",
      new_text: "c = d\ne = f",
    })._unsafeUnwrap();

    expect(out).toContain("  $$\n  c = d\n  e = f\n  $$\n");
  });

  it("Keeps the info on the opening delimiter", () => {
    const out = markdownRegionSet({
      md_text: "$$tag\nx\n$$\n",
      start_line: 2,
      kind: "math",
      new_text: "y",
    })._unsafeUnwrap();

    expect(out).toBe("$$tag\ny\n$$\n");
  });

  it("Inserts into a block that had nothing in it", () => {
    const out = markdownRegionSet({
      md_text: "$$\n$$\n",
      start_line: 1,
      kind: "math",
      new_text: "a = b",
    })._unsafeUnwrap();

    expect(out).toBe("$$\na = b\n$$\n");
  });

  it("Empties the body without touching the delimiters", () => {
    const out = markdownRegionSet({
      md_text: maths,
      start_line: 4,
      kind: "math",
      new_text: "",
    })._unsafeUnwrap();

    expect(out).toContain("$$\n$$\n");
  });

  it("Refuses a body that would close the block early", () => {
    const result = markdownRegionSet({
      md_text: maths,
      start_line: 4,
      kind: "math",
      new_text: "a = b\n$$\nc = d",
    });

    expect(result._unsafeUnwrapErr()).toMatch(/cannot hold a line starting with "\$\$"/);
  });
});

describe("Choosing the region automatically", () => {
  const nested = "## Section\n\n- item\n  ```python\n  x = 1\n  ```\n";

  it("Prefers the code block the cursor is inside", () => {
    const region = markdownRegionGet({
      md_text: nested,
      start_line: 5,
      kind: "auto",
    })._unsafeUnwrap();

    expect(region).toMatchObject({ kind: "code", value: "x = 1", indent: 2 });
  });

  it("Prefers the list item over the section around it", () => {
    const region = markdownRegionGet({ md_text: doc, start_line: 9, kind: "auto" })._unsafeUnwrap();
    expect(region.kind).toBe("list");
  });

  it("Falls back to the section when the cursor is in prose", () => {
    const region = markdownRegionGet({
      md_text: doc,
      start_line: 15,
      kind: "auto",
    })._unsafeUnwrap();

    expect(region.kind).toBe("heading");
  });

  it("Refuses a document with none of the six", () => {
    const result = markdownRegionGet({ md_text: "just prose\n", start_line: 1, kind: "auto" });
    expect(result._unsafeUnwrapErr()).toMatch(
      /not in a code block, a math block, a list item, an admonition, a footnote or a section/,
    );
  });

  it("Prefers the admonition over the section around it", () => {
    const region = markdownRegionGet({
      md_text: callouts,
      start_line: 4,
      kind: "auto",
    })._unsafeUnwrap();

    expect(region.kind).toBe("admonition");
  });

  it("Prefers an admonition nested in a list item over the item", () => {
    const region = markdownRegionGet({
      md_text: callouts,
      start_line: 12,
      kind: "auto",
    })._unsafeUnwrap();

    expect(region).toMatchObject({ kind: "admonition", value: "nested in a list" });
  });

  it("Prefers a list item nested in an admonition over the admonition", () => {
    const region = markdownRegionGet({
      md_text: "> [!NOTE]\n> - item\n>   - child\n",
      start_line: 3,
      kind: "auto",
    })._unsafeUnwrap();

    expect(region.kind).toBe("list");
  });

  it("Prefers the math block over the section around it", () => {
    const region = markdownRegionGet({
      md_text: maths,
      start_line: 4,
      kind: "auto",
    })._unsafeUnwrap();

    expect(region).toMatchObject({ kind: "math", value: "E = mc^2", lang: "latex" });
  });

  it("Prefers a math block nested in a list item over the item", () => {
    const region = markdownRegionGet({
      md_text: maths,
      start_line: 10,
      kind: "auto",
    })._unsafeUnwrap();

    expect(region).toMatchObject({ kind: "math", value: "a = b", indent: 2 });
  });

  it("Prefers a math block nested in an admonition over the callout", () => {
    const region = markdownRegionGet({
      md_text: maths,
      start_line: 15,
      kind: "auto",
    })._unsafeUnwrap();

    expect(region).toMatchObject({ kind: "math", value: "x = 1", quote: 1 });
  });

  it("Treats inline math as part of its section", () => {
    const region = markdownRegionGet({
      md_text: "# Title\n\nprose with $x$ in it\n",
      start_line: 3,
      kind: "auto",
    })._unsafeUnwrap();

    expect(region.kind).toBe("heading");
  });

  it("Treats a plain blockquote as part of its section", () => {
    const region = markdownRegionGet({
      md_text: callouts,
      start_line: 14,
      kind: "auto",
    })._unsafeUnwrap();

    expect(region.kind).toBe("heading");
  });

  it("Writes back to the region it would have read", () => {
    const out = markdownRegionSet({
      md_text: nested,
      start_line: 4,
      kind: "auto",
      new_text: "y = 2",
    })._unsafeUnwrap();

    expect(out).toBe("## Section\n\n- item\n  ```python\n  y = 2\n  ```\n");
  });
});
