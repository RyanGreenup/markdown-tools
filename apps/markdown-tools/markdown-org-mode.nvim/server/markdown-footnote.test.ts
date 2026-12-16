import { describe, expect, it } from "vitest";
import {
  collect_footnote_keys,
  footnote_key,
  markdownFootnoteInsert,
  markdownFootnoteInsertEdits,
} from "./markdown-footnote.ts";
import { markdownRegionGet } from "./markdown-region.ts";

// Use the _unsafe API in tests
// https://github.com/supermacro/neverthrow/issues/211#issuecomment-1554742774

const doc = `# Title

First paragraph, the one being annotated.

Second paragraph.

- a bullet
  - a nested bullet
- another bullet

Last paragraph.
`;

/** The digest prefix "A note about it." hashes to, at the default seven. */
const KEY = "309d23e";

describe("Naming a footnote", () => {
  it("Hashes the content, so the same note is always called the same thing", () => {
    expect(footnote_key("A note about it.", new Set(), 7)).toBe(KEY);
    expect(footnote_key("A note about it.", new Set(), 12)).toBe("309d23eeaba0");
  });

  it("Widens the key rather than colliding with something else", () => {
    expect(footnote_key("A note about it.", new Set([KEY]), 7)).toBe("309d23ee");
  });

  it("Counts when widening cannot help, two notes saying the same thing", () => {
    // Every prefix of a digest is a prefix of itself, so no width is free: this
    // is what a document that already footnotes these exact words looks like.
    const digest = footnote_key("A note about it.", new Set(), 64);
    const taken = new Set<string>();
    for (let width = 12; width <= digest.length; width++) taken.add(digest.slice(0, width));

    expect(footnote_key("A note about it.", taken, 12)).toBe("309d23eeaba0-2");
  });

  it("Reads the names already spoken for off the tree", () => {
    const taken = collect_footnote_keys(
      "Prose[^one] and[^two].\n\n[^one]:\n    Body.\n\n[^two]:\n    Body.\n",
    );
    expect(taken).toEqual(new Set(["one", "two"]));
  });

  it("Does not reserve a marker with no definition under it, which defines nothing", () => {
    expect(collect_footnote_keys("Prose[^stray].\n").size).toBe(0);
  });

  it("Does not count a marker written inside a fenced block", () => {
    const taken = collect_footnote_keys("```\n[^fenced]: not a definition\n```\n");
    expect(taken.size).toBe(0);
  });
});

describe("Inserting a footnote", () => {
  it("Writes the reference at the cursor and the definition below the paragraph", () => {
    const out = markdownFootnoteInsert({
      md_text: doc,
      start_line: 3,
      character: 15,
      content: "A note about it.",
    })._unsafeUnwrap();

    expect(out).toContain(`First paragraph[^${KEY}], the one being annotated.`);
    expect(out).toContain(
      `First paragraph[^${KEY}], the one being annotated.\n\n[^${KEY}]:\n    A note about it.\n\nSecond paragraph.`,
    );
  });

  it("Reports the cursor just past the reference it wrote", () => {
    const result = markdownFootnoteInsertEdits({
      md_text: doc,
      start_line: 3,
      character: 15,
      content: "A note about it.",
    })._unsafeUnwrap();

    expect(result).toMatchObject({
      key: KEY,
      line: 2,
      character: 15 + `[^${KEY}]`.length,
    });
  });

  it("Clears the whole list when the cursor is inside one", () => {
    const out = markdownFootnoteInsert({
      md_text: doc,
      start_line: 8,
      character: 12,
      content: "A note about it.",
    })._unsafeUnwrap();

    // Column 0, below the last bullet: a definition indented under an item is
    // read as part of that item and defines nothing.
    expect(out).toContain(
      `- another bullet\n\n[^${KEY}]:\n    A note about it.\n\nLast paragraph.`,
    );
  });

  it("Puts each paragraph of a multi-line note under the same label", () => {
    const out = markdownFootnoteInsert({
      md_text: doc,
      start_line: 3,
      character: 15,
      content: "One.\n\nTwo.",
    })._unsafeUnwrap();

    expect(out).toContain("]:\n    One.\n\n    Two.\n");
  });

  it("Gives the second note of the same wording a name of its own", () => {
    const once = markdownFootnoteInsert({
      md_text: doc,
      start_line: 3,
      character: 15,
      content: "A note about it.",
    })._unsafeUnwrap();

    const twice = markdownFootnoteInsert({
      md_text: once,
      start_line: 3,
      character: 5,
      content: "A note about it.",
    })._unsafeUnwrap();

    const keys = [...twice.matchAll(/^\[\^([^\]]+)\]:/gm)].map((match) => match[1]);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
  });

  it("Honours the key length it is given", () => {
    const out = markdownFootnoteInsert({
      md_text: doc,
      start_line: 3,
      character: 15,
      content: "A note about it.",
      key_length: 12,
    })._unsafeUnwrap();

    expect(out).toContain("[^309d23eeaba0]:");
  });

  it("Clamps a cursor past the end of its line", () => {
    const out = markdownFootnoteInsert({
      md_text: doc,
      start_line: 3,
      character: 999,
      content: "A note about it.",
    })._unsafeUnwrap();

    expect(out).toContain(`First paragraph, the one being annotated.[^${KEY}]`);
  });

  it("Writes at the end of a file with no trailing newline", () => {
    const out = markdownFootnoteInsert({
      md_text: "Only line.",
      start_line: 1,
      character: 10,
      content: "A note about it.",
    })._unsafeUnwrap();

    expect(out).toBe(`Only line.[^${KEY}]\n\n[^${KEY}]:\n    A note about it.`);
  });

  it("Refuses a note with nothing to say", () => {
    const result = markdownFootnoteInsert({
      md_text: doc,
      start_line: 3,
      character: 0,
      content: "   ",
    });

    expect(result._unsafeUnwrapErr()).toMatch(/needs something to say/);
  });

  it("Refuses a line outside the document", () => {
    const result = markdownFootnoteInsert({
      md_text: doc,
      start_line: 999,
      character: 0,
      content: "A note about it.",
    });

    expect(result._unsafeUnwrapErr()).toMatch(/Line 999 is not in the document/);
  });

  it("Writes something the region editor can read straight back", () => {
    const out = markdownFootnoteInsert({
      md_text: doc,
      start_line: 3,
      character: 15,
      content: "A note about it.",
    })._unsafeUnwrap();

    const label = out.split("\n").indexOf(`[^${KEY}]:`);
    const region = markdownRegionGet({
      md_text: out,
      start_line: label + 2,
      kind: "auto",
    })._unsafeUnwrap();

    expect(region).toMatchObject({ kind: "footnote", value: "A note about it.", indent: 4 });
  });
});
