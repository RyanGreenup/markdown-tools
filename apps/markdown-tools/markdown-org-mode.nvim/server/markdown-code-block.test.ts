import { describe, expect, it } from "vitest";
import {
  markdownCodeBlockGet,
  markdownCodeBlockSet,
  markdownCodeBlockSetEdits,
} from "./markdown-code-block.ts";
import { currentLanguage } from "./parse/document.ts";

// Use the _unsafe API in tests
// https://github.com/supermacro/neverthrow/issues/211#issuecomment-1554742774

const doc = `# Title

\`\`\`python meta here
x = 1
y = 2
\`\`\`

Some prose.
`;

describe("Locating a block", () => {
  it("Reports the info string, body and fence", () => {
    const block = markdownCodeBlockGet({ md_text: doc, start_line: 4 })._unsafeUnwrap();

    expect(block).toMatchObject({
      lang: "python",
      meta: "meta here",
      value: "x = 1\ny = 2",
      indent: 0,
      fence_char: "`",
      fence_length: 3,
      open_line: 2,
      close_line: 5,
      body_start_line: 3,
      body_end_line: 5,
    });
  });

  it("Finds the block from its opening fence", () => {
    const block = markdownCodeBlockGet({ md_text: doc, start_line: 3 })._unsafeUnwrap();
    expect(block.open_line).toBe(2);
  });

  it("Finds the block from its closing fence", () => {
    const block = markdownCodeBlockGet({ md_text: doc, start_line: 6 })._unsafeUnwrap();
    expect(block.open_line).toBe(2);
  });

  it("Walks up to the block above when asked", () => {
    const block = markdownCodeBlockGet({
      md_text: doc,
      start_line: 8,
      look_up_for_block: true,
    })._unsafeUnwrap();

    expect(block.open_line).toBe(2);
  });

  it("Refuses a line outside any block", () => {
    const result = markdownCodeBlockGet({ md_text: doc, start_line: 8 });
    expect(result._unsafeUnwrapErr()).toContain("not in a code block");
  });

  it("Refuses when there is no block above", () => {
    const result = markdownCodeBlockGet({
      md_text: doc,
      start_line: 1,
      look_up_for_block: true,
    });

    expect(result._unsafeUnwrapErr()).toContain("No code block found");
  });

  it("Refuses a line number below 1", () => {
    const result = markdownCodeBlockGet({ md_text: doc, start_line: 0 });
    expect(result._unsafeUnwrapErr()).toContain("must be >= 1");
  });
});

describe("Setting the body", () => {
  it("Replaces the body and keeps the info string", () => {
    const result = markdownCodeBlockSet({
      md_text: doc,
      start_line: 4,
      new_text: "print('hi')\n",
    });

    expect(result._unsafeUnwrap()).toBe(`# Title

\`\`\`python meta here
print('hi')
\`\`\`

Some prose.
`);
  });

  it("Treats a missing trailing newline the same", () => {
    const withNewline = markdownCodeBlockSet({
      md_text: doc,
      start_line: 4,
      new_text: "a\nb\n",
    });
    const without = markdownCodeBlockSet({
      md_text: doc,
      start_line: 4,
      new_text: "a\nb",
    });

    expect(without._unsafeUnwrap()).toBe(withNewline._unsafeUnwrap());
    expect(without._unsafeUnwrap()).toContain("```python meta here\na\nb\n```");
  });

  it("Keeps a body that ends in a blank line", () => {
    const result = markdownCodeBlockSet({
      md_text: doc,
      start_line: 4,
      new_text: "a\n\n",
    });

    expect(result._unsafeUnwrap()).toContain("```python meta here\na\n\n```");
  });

  it("Empties the block when given no text", () => {
    const result = markdownCodeBlockSet({ md_text: doc, start_line: 4, new_text: "" });

    expect(result._unsafeUnwrap()).toBe(`# Title

\`\`\`python meta here
\`\`\`

Some prose.
`);
  });

  it("Fills an empty block", () => {
    const result = markdownCodeBlockSet({
      md_text: "```py\n```\n",
      start_line: 1,
      new_text: "a\nb",
    });

    expect(result._unsafeUnwrap()).toBe("```py\na\nb\n```\n");
  });

  it("Emits a single edit spanning the body", () => {
    const result = markdownCodeBlockSetEdits({
      md_text: doc,
      start_line: 4,
      new_text: "z\n",
    });

    expect(result._unsafeUnwrap()).toEqual([
      {
        range: { start: { line: 3, character: 0 }, end: { line: 5, character: 0 } },
        newText: "z\n",
      },
    ]);
  });
});

describe("Indented blocks", () => {
  const inList = `- item

  \`\`\`js
  a()
  \`\`\`
`;

  it("Reports the indentation", () => {
    const block = markdownCodeBlockGet({ md_text: inList, start_line: 4 })._unsafeUnwrap();
    expect(block.indent).toBe(2);
  });

  it("Indents the new body to match the fence", () => {
    const result = markdownCodeBlockSet({
      md_text: inList,
      start_line: 4,
      new_text: "b()\nc()",
    });

    expect(result._unsafeUnwrap()).toBe(`- item

  \`\`\`js
  b()
  c()
  \`\`\`
`);
  });

  it("Leaves blank lines unpadded", () => {
    const result = markdownCodeBlockSet({
      md_text: inList,
      start_line: 4,
      new_text: "b()\n\nc()",
    });

    expect(result._unsafeUnwrap()).toContain("  b()\n\n  c()\n");
  });

  // One of the few places the two languages differ by design: MDX has no
  // indented code, because indentation is how JSX is laid out.
  it.skipIf(currentLanguage() === "mdx")("Refuses a four-space indented code block", () => {
    const result = markdownCodeBlockGet({
      md_text: "text\n\n    indented\n    code\n",
      start_line: 3,
    });

    expect(result._unsafeUnwrapErr()).toContain("indented code block");
  });

  it.skipIf(currentLanguage() !== "mdx")("Reads four-space indentation as prose in MDX", () => {
    const result = markdownCodeBlockGet({
      md_text: "text\n\n    indented\n    code\n",
      start_line: 3,
    });

    expect(result._unsafeUnwrapErr()).toContain("not in a code block");
  });
});

describe("Fence collisions", () => {
  it("Grows both fences past a run in the content", () => {
    const result = markdownCodeBlockSet({
      md_text: "```md\nold\n```\n",
      start_line: 2,
      new_text: "```\nnested\n```",
    });

    expect(result._unsafeUnwrap()).toBe("````md\n```\nnested\n```\n````\n");
  });

  it("Grows past the longest run, not just the first", () => {
    const result = markdownCodeBlockSet({
      md_text: "```md\nold\n```\n",
      start_line: 2,
      new_text: "```\n````\n",
    });

    expect(result._unsafeUnwrap()).toBe("`````md\n```\n````\n`````\n");
  });

  it("Leaves the fence alone when the run is not at the start of a line", () => {
    const result = markdownCodeBlockSet({
      md_text: "```ts\nold\n```\n",
      start_line: 2,
      new_text: 'const s = "```";',
    });

    expect(result._unsafeUnwrap()).toBe('```ts\nconst s = "```";\n```\n');
  });

  it("Leaves the fence alone for a run shorter than it", () => {
    const result = markdownCodeBlockSet({
      md_text: "```ts\nold\n```\n",
      start_line: 2,
      new_text: "`` inline ``",
    });

    expect(result._unsafeUnwrap()).toBe("```ts\n`` inline ``\n```\n");
  });

  it("Grows a tilde fence with tildes", () => {
    const result = markdownCodeBlockSet({
      md_text: "~~~md\nold\n~~~\n",
      start_line: 2,
      new_text: "~~~\nnested\n~~~",
    });

    expect(result._unsafeUnwrap()).toBe("~~~~md\n~~~\nnested\n~~~\n~~~~\n");
  });

  it("Ignores backticks in a tilde-fenced block", () => {
    const result = markdownCodeBlockSet({
      md_text: "~~~md\nold\n~~~\n",
      start_line: 2,
      new_text: "```\nnested\n```",
    });

    expect(result._unsafeUnwrap()).toBe("~~~md\n```\nnested\n```\n~~~\n");
  });
});

describe("Unterminated blocks", () => {
  it("Replaces the body of a block that runs to end of file", () => {
    const result = markdownCodeBlockSet({
      md_text: "```py\ntail\n",
      start_line: 2,
      new_text: "new",
    });

    expect(result._unsafeUnwrap()).toBe("```py\nnew\n");
  });

  it("Handles a file with no trailing newline", () => {
    const result = markdownCodeBlockSet({
      md_text: "```py\ntail",
      start_line: 2,
      new_text: "new",
    });

    expect(result._unsafeUnwrap()).toBe("```py\nnew\n");
  });

  it("Reports no closing fence", () => {
    const block = markdownCodeBlockGet({
      md_text: "```py\ntail\n",
      start_line: 2,
    })._unsafeUnwrap();

    expect(block.close_line).toBeUndefined();
  });

  it("Grows only the opening fence when there is no closing one", () => {
    const result = markdownCodeBlockSet({
      md_text: "```md\ntail\n",
      start_line: 2,
      new_text: "```\nnested",
    });

    expect(result._unsafeUnwrap()).toBe("````md\n```\nnested\n");
  });

  it("Fills a block that is nothing but an opening fence", () => {
    const result = markdownCodeBlockSet({
      md_text: "```py",
      start_line: 1,
      new_text: "a",
    });

    expect(result._unsafeUnwrap()).toBe("```py\na\n");
  });
});
