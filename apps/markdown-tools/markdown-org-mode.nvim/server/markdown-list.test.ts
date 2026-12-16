import { describe, expect, it } from "vitest";
import { parseTree } from "./parse/document.ts";
import type { ListItem } from "mdast";
import { type WithPosition } from "./markdown-heading.ts";
import {
  isInListItem,
  markdownListDemote,
  markdownListDemoteEdits,
  markdownListPromote,
  markdownListPromoteEdits,
} from "./markdown-list.ts";

const nested = `- alpha
- beta
  - beta child
  - beta other
- gamma
`;

describe("Demotes list items", () => {
  it("Nests an item under the item above it", () => {
    const result = markdownListDemote({ start_line: 5, md_text: nested });

    // Use _unsafe API in tests
    // https://github.com/supermacro/neverthrow/issues/211#issuecomment-1554742774
    expect(result._unsafeUnwrap()).toBe(`- alpha
- beta
  - beta child
  - beta other
  - gamma
`);
  });

  it("Carries the children along when subchildren are included", () => {
    const result = markdownListDemote({
      start_line: 2,
      md_text: `- alpha
- beta
  - beta child
`,
      include_subchildren: true,
    });

    expect(result._unsafeUnwrap()).toBe(`- alpha
  - beta
    - beta child
`);
  });

  it("Leaves the children where they are when subchildren are excluded", () => {
    const result = markdownListDemote({
      start_line: 2,
      md_text: `- alpha
- beta
  - beta child
`,
      include_subchildren: false,
    });

    // beta slides down to the child's column, so the two become siblings and
    // the child's rendered indentation never changes.
    expect(result._unsafeUnwrap()).toBe(`- alpha
  - beta
  - beta child
`);
  });

  it("Refuses to demote the first item in a list", () => {
    const result = markdownListDemote({ start_line: 1, md_text: nested });

    expect(result._unsafeUnwrapErr()).toContain("first item in its list");
  });

  it("Adopts the column an existing nested list already uses", () => {
    // The child list is indented four, not two. Demoting gamma has to agree
    // with that or it would start a second list rather than join this one.
    const result = markdownListDemote({
      start_line: 4,
      md_text: `- alpha
- beta
    - beta child
- gamma
`,
    });

    expect(result._unsafeUnwrap()).toBe(`- alpha
- beta
    - beta child
    - gamma
`);
  });

  it("Indents under an ordered marker by the marker's own width", () => {
    const result = markdownListDemote({
      start_line: 2,
      md_text: `1. one
2. two
`,
    });

    expect(result._unsafeUnwrap()).toBe(`1. one
   1. two
`);
  });

  it("Indents under a two-digit ordered marker by four", () => {
    const result = markdownListDemote({
      start_line: 2,
      md_text: `10. ten
11. eleven
`,
    });

    expect(result._unsafeUnwrap()).toBe(`10. ten
    1. eleven
`);
  });

  it("Indents under a task item by the marker width, not past the checkbox", () => {
    // `- [ ] ` is six characters but the marker is two. Six would be an
    // indented code block rather than a nested list.
    const result = markdownListDemote({
      start_line: 2,
      md_text: `- [ ] task
- [x] done
`,
    });

    expect(result._unsafeUnwrap()).toBe(`- [ ] task
  - [x] done
`);
  });

  it("Moves a continuation line with the item that owns it", () => {
    const result = markdownListDemote({
      start_line: 2,
      md_text: `- alpha
- beta
  wrapped onto a second line
`,
    });

    expect(result._unsafeUnwrap()).toBe(`- alpha
  - beta
    wrapped onto a second line
`);
  });
});

describe("Promotes list items", () => {
  it("Lifts an item beside the item that contained it", () => {
    const result = markdownListPromote({ start_line: 3, md_text: nested });

    expect(result._unsafeUnwrap()).toBe(`- alpha
- beta
- beta child
  - beta other
- gamma
`);
  });

  it("Carries the children along when subchildren are included", () => {
    const result = markdownListPromote({
      start_line: 2,
      md_text: `- alpha
  - beta
    - beta child
`,
      include_subchildren: true,
    });

    expect(result._unsafeUnwrap()).toBe(`- alpha
- beta
  - beta child
`);
  });

  it("Leaves the children where they are when subchildren are excluded", () => {
    const result = markdownListPromote({
      start_line: 2,
      md_text: `- alpha
  - beta
    - beta child
`,
      include_subchildren: false,
    });

    expect(result._unsafeUnwrap()).toBe(`- alpha
- beta
    - beta child
`);
  });

  it("Refuses to promote an item already at the outermost level", () => {
    const result = markdownListPromote({ start_line: 1, md_text: nested });

    expect(result._unsafeUnwrapErr()).toContain("already at the outermost level");
  });
});

describe("Keeping a promoted item inside its list", () => {
  // A bullet nested under an ordered item. Promoting puts it in column 0,
  // where the changed marker ends the ordered list and starts a new one, so
  // the item is no longer nested and no demote can put it back.
  const mixed = `1. foo
   - bar
     - ugh
       - baz
`;

  it("Refuses a promote that would leave the list", () => {
    const result = markdownListPromote({ start_line: 2, md_text: mixed });

    expect(result._unsafeUnwrapErr()).toContain("would leave the list");
  });

  it("Refuses it with the subtree too", () => {
    const result = markdownListPromote({
      start_line: 2,
      md_text: mixed,
      include_subchildren: true,
    });

    expect(result._unsafeUnwrapErr()).toContain("would leave the list");
  });

  it("Allows it when asked to", () => {
    const result = markdownListPromote({
      start_line: 2,
      md_text: mixed,
      include_subchildren: true,
      keep_within_list: false,
    });

    expect(result._unsafeUnwrap()).toBe(`1. foo
- bar
  - ugh
    - baz
`);
  });

  it("Refuses a bullet that does not match the bullet around it", () => {
    // `-` and `*` are different lists to CommonMark, so this is the same
    // one-way trip as the ordered case, just less obviously.
    const result = markdownListPromote({ start_line: 2, md_text: "- foo\n  * bar\n" });

    expect(result._unsafeUnwrapErr()).toContain("would leave the list");
  });

  it("Refuses an ordered delimiter that does not match", () => {
    const result = markdownListPromote({ start_line: 2, md_text: "1. foo\n   1) bar\n" });

    expect(result._unsafeUnwrapErr()).toContain("would leave the list");
  });

  it("Allows a promote that stays in the list", () => {
    const result = markdownListPromote({ start_line: 2, md_text: "- foo\n  - bar\n" });

    expect(result._unsafeUnwrap()).toBe("- foo\n- bar\n");
  });

  it("Ignores the digits when comparing ordered markers", () => {
    // `10.` and `1.` are one list; only the delimiter has to match.
    const result = markdownListPromote({ start_line: 2, md_text: "10. ten\n    1. two\n" });

    expect(result._unsafeUnwrap()).toBe("10. ten\n1. two\n");
  });

  it("Leaves demote alone, which cannot take an item out of a list", () => {
    // Same mixed-marker document, and a demote in it is still fine: nesting
    // deeper never changes which list an item's marker has to agree with.
    const result = markdownListDemote({
      start_line: 3,
      md_text: `1. foo
   - bar
   - ugh
`,
    });

    expect(result._unsafeUnwrap()).toBe(`1. foo
   - bar
     - ugh
`);
  });
});

describe("Leaves everything it was not asked to touch alone", () => {
  it("Preserves bullet characters, emphasis style and wikilinks", () => {
    // Every one of these is rewritten by a re-serializing round trip, which is
    // the reason this module edits indentation and nothing else.
    const md_text = `+ see [[Some Page]]
+ _em_ and __strong__
`;
    const result = markdownListDemote({ start_line: 2, md_text });

    expect(result._unsafeUnwrap()).toBe(`+ see [[Some Page]]
  + _em_ and __strong__
`);
  });

  it("Leaves the numbers of items it did not move alone", () => {
    const result = markdownListDemote({
      start_line: 3,
      md_text: `1. one
2. two
3. three
`,
    });

    // `three` is renumbered because it starts a new sublist, and an ordered
    // item may only interrupt a paragraph if its number is 1. `one` and `two`
    // did not move and are not touched.
    expect(result._unsafeUnwrap()).toBe(`1. one
2. two
   1. three
`);
  });

  it("Leaves the number alone when joining an existing sublist", () => {
    // No paragraph to interrupt: the sublist is already open, so the number
    // carries no structural weight and is left as the author wrote it.
    const result = markdownListDemote({
      start_line: 3,
      md_text: `1. foo
   1. a
2. bar
`,
    });

    expect(result._unsafeUnwrap()).toBe(`1. foo
   1. a
   2. bar
`);
  });

  it("Leaves prose and headings outside the list byte-identical", () => {
    const md_text = `# Title

Some prose with _emphasis_.

- alpha
- beta

More prose.
`;
    const result = markdownListDemote({ start_line: 6, md_text });

    expect(result._unsafeUnwrap()).toBe(`# Title

Some prose with _emphasis_.

- alpha
  - beta

More prose.
`);
  });

  it("Emits one edit per moved line, touching only the indentation", () => {
    const result = markdownListDemoteEdits({
      start_line: 2,
      md_text: `- alpha
- beta
  wrapped
`,
    });

    expect(result._unsafeUnwrap()).toEqual([
      {
        range: { start: { line: 1, character: 0 }, end: { line: 1, character: 0 } },
        newText: "  ",
      },
      {
        range: { start: { line: 2, character: 0 }, end: { line: 2, character: 0 } },
        newText: "  ",
      },
    ]);
  });

  it("Removes indentation rather than content when promoting", () => {
    const result = markdownListPromoteEdits({
      start_line: 2,
      md_text: `- alpha
  - beta
`,
    });

    expect(result._unsafeUnwrap()).toEqual([
      {
        range: { start: { line: 1, character: 0 }, end: { line: 1, character: 2 } },
        newText: "",
      },
    ]);
  });

  it("Takes only the whitespace a lazy continuation line actually has", () => {
    // The second line carries no indentation to give up. Taking a character
    // anyway would delete the first letter of the word.
    const result = markdownListPromote({
      start_line: 2,
      md_text: `- alpha
  - beta
lazy continuation
`,
    });

    expect(result._unsafeUnwrap()).toBe(`- alpha
- beta
lazy continuation
`);
  });
});

describe("Producing markdown that means what it looks like", () => {
  // Asserting on the text alone is not enough: `1. one\n   2. two` looks like
  // a sublist and parses as one paragraph, because an ordered item may only
  // interrupt a paragraph if its number is 1. These cases re-parse the result
  // and ask where the moved item actually ended up.

  /** The nesting depth of the innermost list item spanning `line`, or -1. */
  function depth_at(md_text: string, line: number): number {
    const ast = parseTree(md_text);
    let deepest = -1;

    const walk = (node: unknown, depth: number): void => {
      const candidate = node as { type?: string; children?: unknown[] };
      if (candidate.type === "list") {
        for (const item of (candidate.children ?? []) as WithPosition<ListItem>[]) {
          if (item.position.start.line <= line && line <= item.position.end.line) {
            deepest = Math.max(deepest, depth);
          }
          for (const child of item.children) walk(child, depth + 1);
        }
        return;
      }
      for (const child of candidate.children ?? []) walk(child, depth);
    };

    walk(ast, 0);
    return deepest;
  }

  /** Where `needle` ends up, as a depth, after `direction` at `line`. */
  function depth_after(
    md_text: string,
    line: number,
    direction: "promote" | "demote",
    needle: string,
  ): { before: number; after: number } {
    const shift = direction === "demote" ? markdownListDemote : markdownListPromote;
    const out = shift({ md_text, start_line: line, include_subchildren: true })._unsafeUnwrap();
    const moved = out.split("\n").findIndex((text) => text.includes(needle)) + 1;
    return { before: depth_at(md_text, line), after: depth_at(out, moved) };
  }

  it.each([
    ["a bullet", "- one\n- two\n", 2, "two"],
    ["an ordered item", "1. one\n2. two\n", 2, "two"],
    ["a two-digit ordered item", "10. ten\n11. eleven\n", 2, "eleven"],
    ["a paren-delimited ordered item", "1) one\n2) two\n", 2, "two"],
    ["an ordered item joining a sublist", "1. foo\n   1. a\n2. bar\n", 3, "bar"],
    ["a task item", "- [ ] a\n- [x] b\n", 2, "b"],
    ["an item with children", "1. one\n2. two\n   - kid\n", 2, "two"],
  ])("Really nests %s one level deeper", (_name, md_text, line, needle) => {
    const { before, after } = depth_after(md_text, line as number, "demote", needle as string);

    expect(after).toBe(before + 1);
  });

  it.each([
    ["a bullet", "- foo\n  - bar\n", 2, "bar"],
    ["an ordered item", "1. foo\n   1. bar\n", 2, "bar"],
  ])("Really lifts %s one level shallower", (_name, md_text, line, needle) => {
    const { before, after } = depth_after(md_text, line as number, "promote", needle as string);

    expect(after).toBe(before - 1);
  });
});

describe("Locating list items", () => {
  it("Finds an item on its marker line", () => {
    expect(isInListItem(nested, 2)).toBe(true);
  });

  it("Finds an item from one of its continuation lines", () => {
    expect(isInListItem("- alpha\n  wrapped\n", 2)).toBe(true);
  });

  it("Reports no item on a line outside every list", () => {
    expect(isInListItem("# Title\n\n- alpha\n", 1)).toBe(false);
  });

  it("Refuses a line number below one", () => {
    const result = markdownListDemote({ start_line: 0, md_text: nested });

    expect(result._unsafeUnwrapErr()).toContain("Line number must be >= 1");
  });

  it("Refuses a line that is not in a list item", () => {
    const result = markdownListDemote({ start_line: 1, md_text: "# Title\n\n- alpha\n" });

    expect(result._unsafeUnwrapErr()).toContain("is not in a list item");
  });

  it("Picks the innermost item when several contain the line", () => {
    // Line 2 is inside both `alpha` and `alpha child`. The inner one is the
    // one the cursor is pointing at, and it is the one with somewhere to go.
    const result = markdownListPromote({
      start_line: 2,
      md_text: `- alpha
  - alpha child
`,
    });

    expect(result._unsafeUnwrap()).toBe(`- alpha
- alpha child
`);
  });
});
