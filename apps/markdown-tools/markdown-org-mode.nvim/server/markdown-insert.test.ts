// Use the _unsafe API in tests, see https://github.com/supermacro/neverthrow/issues/211

import { describe, expect, it } from "vitest";
import { markdownInsertEditsFor, markdownInsertFor } from "./markdown-insert.ts";

/** A document with both outlines in it, and a list of each marker style. */
const doc = `# Title

prose

- alpha
  - child
- beta

1. one
2. two
`;

const insert = (md_text: string, start_line: number, relation: "sibling" | "child") =>
  markdownInsertFor("auto", { md_text, start_line }, relation)._unsafeUnwrap();

describe("Inserting beside a list item", () => {
  it("Writes a sibling at the item's own column, below everything nested under it", () => {
    // `- alpha` owns `  - child`, so the sibling goes after the child, not
    // between the two, which would have adopted it.
    expect(insert(doc, 5, "sibling")).toContain("- alpha\n  - child\n- \n- beta");
  });

  it("Keeps the bullet character, because changing it would start a new list", () => {
    expect(insert("* alpha\n", 1, "sibling")).toBe("* alpha\n* \n");
    expect(insert("+ alpha\n", 1, "sibling")).toBe("+ alpha\n+ \n");
  });

  it("Counts an ordered sibling on from the item it sits beside", () => {
    expect(insert(doc, 10, "sibling")).toContain("1. one\n2. two\n3. \n");
  });

  it("Keeps the ordered delimiter, `1)` being a different list from `1.`", () => {
    expect(insert("1) one\n", 1, "sibling")).toBe("1) one\n2) \n");
  });

  it("Writes a task item's sibling unchecked", () => {
    expect(insert("- [x] done\n", 1, "sibling")).toBe("- [x] done\n- [ ] \n");
    expect(insert("- [ ] todo\n", 1, "sibling")).toBe("- [ ] todo\n- [ ] \n");
  });

  it("Reports the cursor at the end of the line it wrote", () => {
    const insertion = markdownInsertEditsFor(
      "auto",
      { md_text: doc, start_line: 10 },
      "sibling",
    )._unsafeUnwrap();

    // Line 10 is `2. two` (1-indexed), so the new line is 0-indexed 10, and
    // `3. ` is three characters wide.
    expect(insertion).toMatchObject({ line: 10, character: 3 });
  });
});

describe("Inserting beneath a list item", () => {
  it("Starts a sublist at the column the item's own marker declares", () => {
    expect(insert("- alpha\n", 1, "child")).toBe("- alpha\n  - \n");
  });

  it("Takes the column from an existing sublist rather than computing one", () => {
    // `- child` sits at column 2 here and at column 4 in the second document.
    // Neither width is written down anywhere; both are read off the sublist.
    expect(insert(doc, 5, "child")).toContain("- alpha\n  - child\n  - \n- beta");
    expect(insert("- alpha\n    - child\n", 1, "child")).toBe("- alpha\n    - child\n    - \n");
  });

  it("Counts on from the last item of a sublist it joins", () => {
    expect(insert("1. one\n   1. deep\n", 1, "child")).toBe("1. one\n   1. deep\n   2. \n");
  });

  it("Numbers a fresh ordered sublist 1, which is the only number that parses", () => {
    // `2.` indented under `1. one` is not a sublist, it is a second line of the
    // paragraph: an ordered item may only interrupt a paragraph if it is 1.
    expect(insert("2. two\n", 1, "child")).toBe("2. two\n   1. \n");
  });

  it("Measures the column off a two-digit marker rather than assuming three", () => {
    expect(insert("10. ten\n", 1, "child")).toBe("10. ten\n    1. \n");
  });

  it("Does not carry a task marker down into the sublist", () => {
    // A sublist under a task is ordinarily its detail, not more tasks.
    expect(insert("- [x] done\n", 1, "child")).toBe("- [x] done\n  - \n");
  });

  it("Measures a task item's column from its marker, not its checkbox", () => {
    expect(insert("- [ ] todo\n", 1, "child")).toBe("- [ ] todo\n  - \n");
  });

  it("Writes no blank line, which would make the list loose", () => {
    expect(insert("- alpha\n- beta\n", 1, "child")).toBe("- alpha\n  - \n- beta\n");
  });
});

describe("Inserting beside or beneath a heading", () => {
  it("Puts a sibling after the whole subtree, at the same depth", () => {
    const md = "# One\n\ntext\n\n## Under\n\nmore\n\n# Two\n";
    expect(insert(md, 1, "sibling")).toBe("# One\n\ntext\n\n## Under\n\nmore\n\n# \n\n# Two\n");
  });

  it("Puts a child in the same place, one level deeper", () => {
    expect(insert("# One\n\ntext\n", 1, "child")).toBe("# One\n\ntext\n\n## \n");
  });

  it("Acts on the section prose belongs to, not on the prose", () => {
    // Line 3 is `prose`, which is inside `# Title`, so the new heading is a
    // sibling of `# Title` and lands at the end of its subtree.
    expect(insert(doc, 3, "sibling")).toBe(`${doc}\n# \n`);
  });

  it("Sits against the content rather than after the gap before the next heading", () => {
    const md = "# One\n\ntext\n\n\n\n# Two\n";
    expect(insert(md, 1, "sibling")).toBe("# One\n\ntext\n\n# \n\n\n\n# Two\n");
  });

  it("Separates itself from the line above with a blank line", () => {
    expect(insert("# One\ntext\n", 1, "child")).toBe("# One\ntext\n\n## \n");
  });

  it("Refuses a child of a level 6 heading, there being no level 7", () => {
    const failure = markdownInsertEditsFor(
      "auto",
      { md_text: "###### Deep\n", start_line: 1 },
      "child",
    )._unsafeUnwrapErr();

    expect(failure).toMatch(/already level 6/);
  });

  it("Allows a sibling of a level 6 heading, which needs no seventh level", () => {
    expect(insert("###### Deep\n", 1, "sibling")).toBe("###### Deep\n\n###### \n");
  });

  it("Refuses a setext heading, whose level is its underline rather than a `#`", () => {
    const failure = markdownInsertEditsFor(
      "auto",
      { md_text: "Title\n=====\n", start_line: 1 },
      "child",
    )._unsafeUnwrapErr();

    expect(failure).toMatch(/setext/);
  });
});

describe("Inserting where there is no outline at all", () => {
  it("Writes a level 1 heading, a bullet only meaning something in a list", () => {
    expect(insert("prose\n", 1, "sibling")).toBe("prose\n\n# \n");
    expect(insert("prose\n", 1, "child")).toBe("prose\n\n# \n");
  });

  it("Lands at the end of the preamble, not above the line the cursor is on", () => {
    // The same placement a real section gets: after everything the implicit
    // one contains, rather than in the middle of the paragraph being read.
    expect(insert("one\ntwo\n", 1, "sibling")).toBe("one\ntwo\n\n# \n");
  });

  it("Stops at the first heading, which the preamble ends at", () => {
    const md = "preamble\n\n# Later\n\nunder it\n";
    expect(insert(md, 1, "sibling")).toBe("preamble\n\n# \n\n# Later\n\nunder it\n");
  });

  it("Writes it at the top of an empty document", () => {
    expect(insert("", 1, "child")).toBe("# \n");
  });
});

describe("Refusing what the caller asked for by name", () => {
  it("Says there is no list rather than quietly writing a heading", () => {
    const failure = markdownInsertEditsFor(
      "list",
      { md_text: doc, start_line: 1 },
      "child",
    )._unsafeUnwrapErr();

    expect(failure).toMatch(/not in a list item/);
  });

  it("Says there is no heading rather than falling back to level 1", () => {
    const failure = markdownInsertEditsFor(
      "heading",
      { md_text: "prose\n", start_line: 1 },
      "sibling",
    )._unsafeUnwrapErr();

    expect(failure).toMatch(/No heading found/);
  });

  it("Refuses a line below 1, the AST being 1-indexed", () => {
    const failure = markdownInsertEditsFor(
      "auto",
      { md_text: doc, start_line: 0 },
      "sibling",
    )._unsafeUnwrapErr();

    expect(failure).toMatch(/must be >= 1/);
  });
});

describe("Inserting at the end of a document with no trailing newline", () => {
  it("Writes the newline the last line is missing", () => {
    expect(insert("- alpha", 1, "sibling")).toBe("- alpha\n- ");
    expect(insert("# One", 1, "child")).toBe("# One\n\n## ");
  });

  it("Reports the line the text actually landed on", () => {
    // The edit's range clamps to the end of the last line, so the new text
    // lands one line past where it was asked for. The cursor has to follow it
    // there rather than to the line that was asked for.
    const insertion = markdownInsertEditsFor(
      "auto",
      { md_text: "- alpha", start_line: 1 },
      "sibling",
    )._unsafeUnwrap();

    expect(insertion).toMatchObject({ line: 1, character: 2 });
  });
});
