import { describe, expect, it } from "vitest";
import {
  markdownHeadingDemote,
  markdownHeadingDemoteEdits,
  markdownHeadingPromote,
  markdownHeadingPromoteEdits,
} from "./markdown-heading.ts";

const start = `# 1.1

## 1.2 CURSOR

### 1.3

# 2.1

## 2.2a

## 2.2b

### 2.3
`;

const demoted = `# 1.1

### 1.2 CURSOR

#### 1.3

# 2.1

## 2.2a

## 2.2b

### 2.3
`;

const promoted = `# 1.1

# 1.2 CURSOR

## 1.3

# 2.1

## 2.2a

## 2.2b

### 2.3
`;

describe("Demotes headings", () => {
  it("Demotes nested children", () => {
    const result = markdownHeadingDemote({
      start_line: 3,
      md_text: start,
      include_subchildren: true,
      look_up_for_heading: false,
    });

    // Use _unsafe API in tests
    // https://github.com/supermacro/neverthrow/issues/211#issuecomment-1554742774
    expect(result._unsafeUnwrap()).toBe(demoted);
  });

  it("Refuses to demote past level 6", () => {
    const result = markdownHeadingDemote({
      start_line: 1,
      md_text: "###### deep\n",
      look_up_for_heading: false,
    });

    expect(result._unsafeUnwrapErr()).toContain("already level 6");
  });
});

describe("Promotes headings", () => {
  it("Promotes nested children", () => {
    const result = markdownHeadingPromote({
      start_line: 3,
      md_text: start,
      include_subchildren: true,
      look_up_for_heading: false,
    });

    expect(result._unsafeUnwrap()).toBe(promoted);
  });

  it("Leaves children alone when subchildren are excluded", () => {
    const result = markdownHeadingPromote({
      start_line: 3,
      md_text: start,
      include_subchildren: false,
      look_up_for_heading: false,
    });

    expect(result._unsafeUnwrap()).toContain("# 1.2 CURSOR\n\n### 1.3");
  });

  it("Refuses to promote a level 1 heading", () => {
    const result = markdownHeadingPromote({
      start_line: 1,
      md_text: start,
      look_up_for_heading: false,
    });

    expect(result._unsafeUnwrapErr()).toContain("already level 1");
  });

  it("Refuses the whole section when a member is at level 1", () => {
    // The section is checked as a whole, so nothing moves if any heading cannot.
    const result = markdownHeadingPromote({
      start_line: 1,
      md_text: start,
      include_subchildren: true,
      look_up_for_heading: false,
    });

    expect(result.isErr()).toBe(true);
  });
});

describe("Edits", () => {
  it("Inserts a marker character when demoting", () => {
    const result = markdownHeadingDemoteEdits({
      start_line: 3,
      md_text: start,
      look_up_for_heading: false,
    });

    expect(result._unsafeUnwrap()).toEqual([
      {
        range: { start: { line: 2, character: 0 }, end: { line: 2, character: 0 } },
        newText: "#",
      },
    ]);
  });

  it("Deletes a marker character when promoting", () => {
    const result = markdownHeadingPromoteEdits({
      start_line: 3,
      md_text: start,
      look_up_for_heading: false,
    });

    expect(result._unsafeUnwrap()).toEqual([
      {
        range: { start: { line: 2, character: 0 }, end: { line: 2, character: 1 } },
        newText: "",
      },
    ]);
  });

  it("Refuses setext headings", () => {
    const result = markdownHeadingPromoteEdits({
      start_line: 1,
      md_text: "Title\n=====\n",
      look_up_for_heading: false,
    });

    expect(result._unsafeUnwrapErr()).toContain("setext");
  });

  it("Edits one heading only when subchildren are excluded", () => {
    const result = markdownHeadingDemoteEdits({
      start_line: 3,
      md_text: start,
      include_subchildren: false,
      look_up_for_heading: false,
    });

    expect(result._unsafeUnwrap()).toHaveLength(1);
  });

  it("Edits the whole section when subchildren are included", () => {
    const result = markdownHeadingDemoteEdits({
      start_line: 3,
      md_text: start,
      include_subchildren: true,
      look_up_for_heading: false,
    });

    expect(result._unsafeUnwrap()).toHaveLength(2);
  });
});

describe("Finding the heading a line belongs to", () => {
  it("Walks up to the owning heading from its body text", () => {
    const result = markdownHeadingDemoteEdits({
      // Line 4 is the blank line under `## 1.2 CURSOR`, not a heading itself.
      start_line: 4,
      md_text: start,
      include_subchildren: false,
      look_up_for_heading: true,
    });

    expect(result._unsafeUnwrap()).toEqual([
      {
        range: { start: { line: 2, character: 0 }, end: { line: 2, character: 0 } },
        newText: "#",
      },
    ]);
  });

  it("Refuses body text with no heading above it", () => {
    const result = markdownHeadingDemoteEdits({
      start_line: 1,
      md_text: "Just prose.\n\n# Title\n",
      look_up_for_heading: true,
    });

    expect(result._unsafeUnwrapErr()).toContain("No heading found at or above line 1");
  });
});
