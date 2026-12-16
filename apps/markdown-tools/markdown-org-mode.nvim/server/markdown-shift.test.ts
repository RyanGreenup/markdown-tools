import { describe, expect, it } from "vitest";
import type { TextEdit } from "vscode-languageserver-protocol";
import { apply_text_edits } from "./markdown-edits.ts";
import {
  markdownDemoteEdits,
  markdownPromoteEdits,
  markdownShiftEditsFor,
  resolveNodeKind,
} from "./markdown-shift.ts";

const document = `# Title

Some prose under the title.

- alpha
- beta

## Section

More prose.
`;

/** The document with a shift applied, so a case reads as before and after. */
function shifted(md_text: string, edits: TextEdit[]): string {
  return apply_text_edits(md_text, edits);
}

describe("Choosing what a shift acts on", () => {
  it("Picks the list item when the cursor is in a list", () => {
    expect(resolveNodeKind(document, 6)).toBe("list");
  });

  it("Picks the heading when the cursor is on prose below one", () => {
    expect(resolveNodeKind(document, 3)).toBe("heading");
  });

  it("Picks the heading when the cursor is on the heading itself", () => {
    expect(resolveNodeKind(document, 8)).toBe("heading");
  });

  it("Picks nothing when there is no heading above and no list around", () => {
    expect(resolveNodeKind("Just prose.\n", 1)).toBeUndefined();
  });

  it("Picks the list even when the list sits under a heading", () => {
    // Both readings are available on line 6. The innermost wins, because that
    // is what the cursor is actually pointing at.
    expect(resolveNodeKind(document, 5)).toBe("list");
  });
});

describe("Shifting whatever is under the cursor", () => {
  it("Demotes a list item from inside the list", () => {
    const result = markdownDemoteEdits({ md_text: document, start_line: 6 });

    // Use _unsafe API in tests
    // https://github.com/supermacro/neverthrow/issues/211#issuecomment-1554742774
    expect(shifted(document, result._unsafeUnwrap())).toBe(`# Title

Some prose under the title.

- alpha
  - beta

## Section

More prose.
`);
  });

  it("Demotes the enclosing heading from prose", () => {
    const result = markdownDemoteEdits({ md_text: document, start_line: 3 });

    expect(shifted(document, result._unsafeUnwrap())).toBe(`## Title

Some prose under the title.

- alpha
- beta

## Section

More prose.
`);
  });

  it("Carries the subtree when asked, from prose", () => {
    const result = markdownDemoteEdits({
      md_text: document,
      start_line: 3,
      include_subchildren: true,
    });

    expect(shifted(document, result._unsafeUnwrap())).toBe(`## Title

Some prose under the title.

- alpha
- beta

### Section

More prose.
`);
  });

  it("Refuses when there is nothing above or around the cursor", () => {
    const result = markdownDemoteEdits({ md_text: "Just prose.\n", start_line: 1 });

    expect(result.isErr()).toBe(true);
  });

  it("Passes a heading refusal through unchanged", () => {
    const result = markdownPromoteEdits({ md_text: document, start_line: 3 });

    expect(result._unsafeUnwrapErr()).toContain("already level 1");
  });

  it("Passes a list refusal through unchanged", () => {
    const result = markdownPromoteEdits({ md_text: document, start_line: 5 });

    expect(result._unsafeUnwrapErr()).toContain("already at the outermost level");
  });
});

describe("Shifting one node kind explicitly", () => {
  it("Demotes the heading above a list when the list is not asked for", () => {
    const result = markdownShiftEditsFor(
      "heading",
      { md_text: document, start_line: 6 },
      "demote",
    );

    expect(shifted(document, result._unsafeUnwrap())).toBe(`## Title

Some prose under the title.

- alpha
- beta

## Section

More prose.
`);
  });

  it("Refuses a list command on a line with no list", () => {
    const result = markdownShiftEditsFor("list", { md_text: document, start_line: 3 }, "demote");

    expect(result._unsafeUnwrapErr()).toContain("is not in a list item");
  });

  it("Refuses a heading command with no heading above", () => {
    const result = markdownShiftEditsFor(
      "heading",
      { md_text: "- alpha\n- beta\n", start_line: 2 },
      "demote",
    );

    expect(result._unsafeUnwrapErr()).toContain("No heading found");
  });

  it("Routes auto to the same place the bare helpers do", () => {
    const auto = markdownShiftEditsFor("auto", { md_text: document, start_line: 6 }, "demote");
    const bare = markdownDemoteEdits({ md_text: document, start_line: 6 });

    expect(auto._unsafeUnwrap()).toEqual(bare._unsafeUnwrap());
  });
});
