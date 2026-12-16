import { describe, expect, it } from "vitest";
import {
  markdownLinkAt,
  markdownLinkSet,
  markdownLinkSetEdits,
  markdownLinkToReferenceEdits,
  render_link,
} from "./markdown-link.ts";
import { apply_text_edits } from "./markdown-edits.ts";

// Use the _unsafe API in tests
// https://github.com/supermacro/neverthrow/issues/211#issuecomment-1554742774

const doc = `Inline [text](https://a.example) here.

Image ![alt](https://img.example/x.png) here.

Autolink <https://b.example> here.

Bare https://c.example here.

Wiki [[Target]] and [[Target|shown]] here.

Reference [shown][id] and collapsed [id2][] here.

[id]: https://d.example
[id2]: https://e.example "Title"
`;

/** The 0-indexed column of `needle` on `line`, 1-indexed. */
function column(line: number, needle: string): number {
  const text = doc.split("\n")[line - 1] ?? "";
  return text.indexOf(needle);
}

/** What `markdownLinkAt` reports for the cursor sitting on `needle`. */
function at(line: number, needle: string) {
  return markdownLinkAt({
    md_text: doc,
    start_line: line,
    character: column(line, needle),
  })._unsafeUnwrap();
}

describe("Reading the link under the cursor", () => {
  it("Reports an inline link", () => {
    expect(at(1, "[text]")).toEqual({
      form: "inline",
      url: "https://a.example",
      text: "text",
    });
  });

  it("Reports an image, which is a link with an alt for its text", () => {
    expect(at(3, "![alt]")).toEqual({
      form: "image",
      url: "https://img.example/x.png",
      text: "alt",
    });
  });

  it("Reports an autolink, which shows its url and so has no text", () => {
    expect(at(5, "<https")).toEqual({
      form: "autolink",
      url: "https://b.example",
      text: "",
    });
  });

  it("Reports a bare url as its own form, not as an autolink", () => {
    expect(at(7, "https")).toEqual({ form: "bare", url: "https://c.example", text: "" });
  });

  it("Reports a wikilink with no alias as having no text of its own", () => {
    expect(at(9, "[[Target]]")).toEqual({ form: "wiki", url: "Target", text: "" });
  });

  it("Reports a wikilink's alias as its text", () => {
    expect(at(9, "[[Target|shown]]")).toEqual({ form: "wiki", url: "Target", text: "shown" });
  });

  it("Reports a reference through its definition, not its label", () => {
    expect(at(11, "[shown][id]")).toEqual({
      form: "reference",
      url: "https://d.example",
      text: "shown",
    });
  });

  it("Reports a collapsed reference, whose text is its label", () => {
    expect(at(11, "[id2][]")).toEqual({
      form: "reference",
      url: "https://e.example",
      text: "id2",
    });
  });

  it("Answers null on prose, which is not a failure but the ordinary case", () => {
    expect(at(1, "here")).toBe(null);
  });

  it("Keeps the markup inside the text rather than the rendered words", () => {
    const found = markdownLinkAt({
      md_text: "A [**bold**](https://x.example) link.\n",
      start_line: 1,
      character: 3,
    })._unsafeUnwrap();

    expect(found?.text).toBe("**bold**");
  });

  it("Sees nothing in a reference whose definition is missing, which is only text", () => {
    // `[text][id]` with no `[id]:` under it is not a reference to CommonMark,
    // and so not one here either: the key writes a new link rather than editing
    // characters that only look like one.
    const found = markdownLinkAt({
      md_text: "A [dangling][nope] link.\n",
      start_line: 1,
      character: 3,
    })._unsafeUnwrap();

    expect(found).toBe(null);
  });

  it("Refuses a line outside the document", () => {
    const result = markdownLinkAt({ md_text: doc, start_line: 999, character: 0 });
    expect(result._unsafeUnwrapErr()).toMatch(/Line 999 is not in the document/);
  });
});

describe("Rendering a link", () => {
  it("Writes an inline link, and an autolink when there is no text", () => {
    expect(render_link("inline", "https://x.example", "shown")).toBe(
      "[shown](https://x.example)",
    );
    expect(render_link("inline", "https://x.example", "")).toBe("<https://x.example>");
  });

  it("Promotes an autolink the moment it is given something to show", () => {
    expect(render_link("autolink", "https://x.example", "shown")).toBe(
      "[shown](https://x.example)",
    );
  });

  it("Keeps a wikilink a wikilink either way", () => {
    expect(render_link("wiki", "Target", "")).toBe("[[Target]]");
    expect(render_link("wiki", "Target", "shown")).toBe("[[Target|shown]]");
  });

  it("Wraps a destination markdown cannot hold bare", () => {
    expect(render_link("inline", "a b.md", "shown")).toBe("[shown](<a b.md>)");
    expect(render_link("inline", "a(b).md", "shown")).toBe("[shown](<a(b).md>)");
  });

  it("Keeps a title it was given", () => {
    expect(render_link("inline", "https://x.example", "shown", "T")).toBe(
      '[shown](https://x.example "T")',
    );
  });
});

describe("Writing a link where there is none", () => {
  it("Inserts an inline link at the cursor", () => {
    const out = markdownLinkSet({
      md_text: "Say more here.\n",
      start_line: 1,
      character: 4,
      url: "https://x.example",
      text: "shown",
      reference: false,
    })._unsafeUnwrap();

    expect(out).toBe("Say [shown](https://x.example)more here.\n");
  });

  it("Inserts an autolink when no text was given", () => {
    const out = markdownLinkSet({
      md_text: "Say .\n",
      start_line: 1,
      character: 4,
      url: "https://x.example",
      text: "",
      reference: false,
    })._unsafeUnwrap();

    expect(out).toBe("Say <https://x.example>.\n");
  });

  it("Reports the cursor just past what it wrote", () => {
    const written = "[shown](https://x.example)";
    const insertion = markdownLinkSetEdits({
      md_text: "Say more here.\n",
      start_line: 1,
      character: 4,
      url: "https://x.example",
      text: "shown",
      reference: false,
    })._unsafeUnwrap();

    expect(insertion).toMatchObject({ line: 0, character: 4 + written.length });
  });

  it("Refuses a link with nowhere to point", () => {
    const result = markdownLinkSet({
      md_text: "Say more.\n",
      start_line: 1,
      character: 0,
      url: "   ",
      text: "shown",
      reference: false,
    });

    expect(result._unsafeUnwrapErr()).toMatch(/needs somewhere to point/);
  });
});

describe("Wrapping a selection", () => {
  it("Uses the selected source as the display text", () => {
    const out = markdownLinkSet({
      md_text: "Read the manual carefully.\n",
      start_line: 1,
      character: 9,
      end_line: 1,
      end_character: 15,
      url: "https://x.example",
      text: "",
      reference: false,
    })._unsafeUnwrap();

    expect(out).toBe("Read the [manual](https://x.example) carefully.\n");
  });

  it("Wraps a selection spanning two lines", () => {
    const out = markdownLinkSet({
      md_text: "one two\nthree four\n",
      start_line: 1,
      character: 4,
      end_line: 2,
      end_character: 5,
      url: "https://x.example",
      text: "",
      reference: false,
    })._unsafeUnwrap();

    expect(out).toBe("one [two\nthree](https://x.example) four\n");
  });

  it("Refuses an empty selection", () => {
    const result = markdownLinkSet({
      md_text: "one two\n",
      start_line: 1,
      character: 4,
      end_line: 1,
      end_character: 4,
      url: "https://x.example",
      text: "",
      reference: false,
    });

    expect(result._unsafeUnwrapErr()).toMatch(/selection is empty/);
  });
});

describe("Writing a new link as a reference", () => {
  it("Writes the label in place and the definition below the paragraph", () => {
    const out = markdownLinkSet({
      md_text: "some text regarding \nmore of it.\n\nNext.\n",
      start_line: 1,
      character: 20,
      url: "http://localhost:38080/",
      text: "some link",
    })._unsafeUnwrap();

    expect(out).toBe(
      "some text regarding [some link]\nmore of it.\n\n[some link]: http://localhost:38080/\n\nNext.\n",
    );
  });

  it("Is the default when nothing says otherwise", () => {
    const out = markdownLinkSet({
      md_text: "Say more.",
      start_line: 1,
      character: 4,
      url: "https://x.example",
      text: "shown",
    })._unsafeUnwrap();

    expect(out).toBe("Say [shown]more.\n\n[shown]: https://x.example");
  });

  it("Merges the two edits at the end of a file with no trailing newline", () => {
    const insertion = markdownLinkSetEdits({
      md_text: "Say",
      start_line: 1,
      character: 3,
      url: "https://x.example",
      text: "shown",
    })._unsafeUnwrap();

    expect(insertion.edits).toHaveLength(1);
    expect(insertion).toMatchObject({ line: 0, character: 3 + "[shown]".length });
  });

  it("Reuses a definition that already points there", () => {
    const out = markdownLinkSet({
      md_text: "Say .\n\n[Shown]: https://x.example\n",
      start_line: 1,
      character: 4,
      url: "https://x.example",
      text: "shown",
    })._unsafeUnwrap();

    expect(out).toBe("Say [shown].\n\n[Shown]: https://x.example\n");
  });

  it("Suffixes a label another url has taken", () => {
    const out = markdownLinkSet({
      md_text: "Say .\n\n[shown]: https://other.example\n",
      start_line: 1,
      character: 4,
      url: "https://x.example",
      text: "shown",
    })._unsafeUnwrap();

    expect(out).toBe(
      "Say [shown][shown-2].\n\n[shown-2]: https://x.example\n\n[shown]: https://other.example\n",
    );
  });

  it("Collapses the label where a bracket after it would be misread", () => {
    const out = markdownLinkSet({
      md_text: "Say (more).\n",
      start_line: 1,
      character: 4,
      url: "https://x.example",
      text: "shown",
    })._unsafeUnwrap();

    expect(out).toBe("Say [shown][](more).\n\n[shown]: https://x.example\n");
  });

  it("Wraps a selection as a reference", () => {
    const out = markdownLinkSet({
      md_text: "Read the manual carefully.\n",
      start_line: 1,
      character: 9,
      end_line: 1,
      end_character: 15,
      url: "https://x.example",
      text: "",
    })._unsafeUnwrap();

    expect(out).toBe("Read the [manual] carefully.\n\n[manual]: https://x.example\n");
  });

  it("Falls back to inline for text a label cannot hold", () => {
    const out = markdownLinkSet({
      md_text: "one two\nthree four\n",
      start_line: 1,
      character: 4,
      end_line: 2,
      end_character: 5,
      url: "https://x.example",
      text: "",
    })._unsafeUnwrap();

    expect(out).toBe("one [two\nthree](https://x.example) four\n");
  });

  it("Still writes an autolink when there is no text", () => {
    const out = markdownLinkSet({
      md_text: "Say .\n",
      start_line: 1,
      character: 4,
      url: "https://x.example",
      text: "",
    })._unsafeUnwrap();

    expect(out).toBe("Say <https://x.example>.\n");
  });

  it("Leaves an existing inline link inline", () => {
    const out = markdownLinkSet({
      md_text: "A [b](https://old.example) c.\n",
      start_line: 1,
      character: 3,
      url: "https://new.example",
      text: "b",
    })._unsafeUnwrap();

    expect(out).toBe("A [b](https://new.example) c.\n");
  });
});

describe("Editing the link under the cursor", () => {
  it("Rewrites an inline link in place", () => {
    const out = markdownLinkSet({
      md_text: doc,
      start_line: 1,
      character: column(1, "[text]"),
      url: "https://new.example",
      text: "renamed",
    })._unsafeUnwrap();

    expect(out).toContain("Inline [renamed](https://new.example) here.");
  });

  it("Collapses an inline link to an autolink when its text is taken away", () => {
    const out = markdownLinkSet({
      md_text: doc,
      start_line: 1,
      character: column(1, "[text]"),
      url: "https://a.example",
      text: "",
    })._unsafeUnwrap();

    expect(out).toContain("Inline <https://a.example> here.");
  });

  it("Keeps an image an image", () => {
    const out = markdownLinkSet({
      md_text: doc,
      start_line: 3,
      character: column(3, "![alt]"),
      url: "https://img.example/y.png",
      text: "a cat",
    })._unsafeUnwrap();

    expect(out).toContain("Image ![a cat](https://img.example/y.png) here.");
  });

  it("Promotes an autolink to an inline link once it has text", () => {
    const out = markdownLinkSet({
      md_text: doc,
      start_line: 5,
      character: column(5, "<https"),
      url: "https://b.example",
      text: "shown",
    })._unsafeUnwrap();

    expect(out).toContain("Autolink [shown](https://b.example) here.");
  });

  it("Leaves an autolink an autolink when its url alone changes", () => {
    const out = markdownLinkSet({
      md_text: doc,
      start_line: 5,
      character: column(5, "<https"),
      url: "https://moved.example",
      text: "",
    })._unsafeUnwrap();

    expect(out).toContain("Autolink <https://moved.example> here.");
  });

  it("Promotes a bare url in place, brackets and all", () => {
    const out = markdownLinkSet({
      md_text: doc,
      start_line: 7,
      character: column(7, "https"),
      url: "https://c.example",
      text: "shown",
    })._unsafeUnwrap();

    expect(out).toContain("Bare [shown](https://c.example) here.");
  });

  it("Gives a wikilink an alias rather than turning it into a url", () => {
    const out = markdownLinkSet({
      md_text: doc,
      start_line: 9,
      character: column(9, "[[Target]]"),
      url: "Target",
      text: "shown",
    })._unsafeUnwrap();

    expect(out).toContain("Wiki [[Target|shown]] and");
  });

  it("Retargets a wikilink and drops an alias that was cleared", () => {
    const out = markdownLinkSet({
      md_text: doc,
      start_line: 9,
      character: column(9, "[[Target|shown]]"),
      url: "Elsewhere",
      text: "",
    })._unsafeUnwrap();

    expect(out).toContain("and [[Elsewhere]] here.");
  });

  it("Sends a reference's new destination to its definition", () => {
    const out = markdownLinkSet({
      md_text: doc,
      start_line: 11,
      character: column(11, "[shown][id]"),
      url: "https://moved.example",
      text: "shown",
    })._unsafeUnwrap();

    expect(out).toContain("Reference [shown][id] and");
    expect(out).toContain("[id]: https://moved.example");
    expect(out).not.toContain("https://d.example");
  });

  it("Keeps the definition's title while changing its url", () => {
    const out = markdownLinkSet({
      md_text: doc,
      start_line: 11,
      character: column(11, "[id2][]"),
      url: "https://moved.example",
      text: "id2",
    })._unsafeUnwrap();

    expect(out).toContain('[id2]: https://moved.example "Title"');
    // Still collapsed: the text is still the label, so the source already says
    // exactly this and there is nothing to rewrite.
    expect(out).toContain("collapsed [id2][] here.");
  });

  it("Writes a collapsed reference out in full when its text stops being its label", () => {
    const out = markdownLinkSet({
      md_text: doc,
      start_line: 11,
      character: column(11, "[id2][]"),
      url: "https://e.example",
      text: "renamed",
    })._unsafeUnwrap();

    expect(out).toContain("collapsed [renamed][id2] here.");
  });


  it("Takes the innermost link, an image inside a link being the image", () => {
    const md = "A [![alt](https://img.example/x.png)](https://a.example) badge.\n";
    const out = markdownLinkSet({
      md_text: md,
      start_line: 1,
      character: md.indexOf("![alt]"),
      url: "https://img.example/y.png",
      text: "alt",
    })._unsafeUnwrap();

    expect(out).toBe("A [![alt](https://img.example/y.png)](https://a.example) badge.\n");
  });
});

/** `md_text` with the link on `needle` (on line `line`, 1-indexed) made a reference. */
function to_reference(md_text: string, line: number, needle: string) {
  const character = (md_text.split("\n")[line - 1] ?? "").indexOf(needle);
  return markdownLinkToReferenceEdits({ md_text, start_line: line, character }).map((insertion) =>
    apply_text_edits(md_text, insertion.edits),
  );
}

describe("Turning an inline link into a reference", () => {
  it("Writes the text as the label and the definition below the paragraph", () => {
    const md = "Intro.\n\n[Hide dates, Governance docs](https://app.example/t/1) here.\nMore.\n\nNext.\n";
    expect(to_reference(md, 3, "[Hide")._unsafeUnwrap()).toBe(
      "Intro.\n\n[Hide dates, Governance docs] here.\nMore.\n\n[Hide dates, Governance docs]: https://app.example/t/1\n\nNext.\n",
    );
  });

  it("Works with the cursor anywhere inside the link", () => {
    const md = "See [docs](https://a.example).\n";
    expect(to_reference(md, 1, "a.example")._unsafeUnwrap()).toBe(
      "See [docs].\n\n[docs]: https://a.example\n",
    );
  });

  it("Handles a link at the very end of a file with no trailing newline", () => {
    expect(to_reference("[docs](https://a.example)", 1, "[docs]")._unsafeUnwrap()).toBe(
      "[docs]\n\n[docs]: https://a.example",
    );
  });

  it("Stacks a second definition under the first rather than above it", () => {
    const md = "[a](https://a.example) and [b](https://b.example)\n\nNext.\n";
    const once = to_reference(md, 1, "[a]")._unsafeUnwrap();
    expect(to_reference(once, 1, "[b]")._unsafeUnwrap()).toBe(
      "[a] and [b]\n\n[a]: https://a.example\n[b]: https://b.example\n\nNext.\n",
    );
  });

  it("Keeps the title", () => {
    expect(to_reference('[a](https://a.example "T")\n', 1, "[a]")._unsafeUnwrap()).toBe(
      '[a]\n\n[a]: https://a.example "T"\n',
    );
  });

  it("Reuses a definition with the same label and destination", () => {
    const md = "[A](https://a.example)\n\n[a]: https://a.example\n";
    expect(to_reference(md, 1, "[A]")._unsafeUnwrap()).toBe("[A]\n\n[a]: https://a.example\n");
  });

  it("Numbers the label when the existing definition points elsewhere", () => {
    const md = "[a](https://b.example)\n\n[a]: https://a.example\n";
    expect(to_reference(md, 1, "[a]")._unsafeUnwrap()).toBe(
      "[a][a 2]\n\n[a]: https://a.example\n[a 2]: https://b.example\n",
    );
  });

  it("Clears a whole list before writing the definition", () => {
    const md = "- [a](https://a.example)\n- b\n";
    expect(to_reference(md, 1, "[a]")._unsafeUnwrap()).toBe(
      "- [a]\n- b\n\n[a]: https://a.example\n",
    );
  });

  it("Refuses off a link, on a reference, and on other spellings", () => {
    expect(to_reference("plain text\n", 1, "text")._unsafeUnwrapErr()).toBe(
      "No link under the cursor",
    );
    expect(to_reference(doc, 11, "[shown]")._unsafeUnwrapErr()).toBe(
      "This link is already a reference",
    );
    expect(to_reference(doc, 5, "<https")._unsafeUnwrapErr()).toBe(
      "Only an inline link can become a reference",
    );
  });
});
