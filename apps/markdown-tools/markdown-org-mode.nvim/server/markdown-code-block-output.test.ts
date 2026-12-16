import { describe, expect, it } from "vitest";
import {
  collect_ids,
  ensure_block_id,
  find_output_block,
  formatter_for,
  output_edits,
  OUTPUT_FORMATTERS,
} from "./markdown-code-block-output.ts";
import { markdownCodeBlockGet } from "./markdown-code-block.ts";
import { apply_text_edits } from "./markdown-edits.ts";
import { meta_string, parse_meta } from "./markdown-code-block-meta.ts";
import type { ExecutionResult } from "./code-execution.ts";

// Use the _unsafe API in tests
// https://github.com/supermacro/neverthrow/issues/211#issuecomment-1554742774

const ran = (over: Partial<ExecutionResult> = {}): ExecutionResult => ({
  stdout: "",
  stderr: "",
  exit_code: 0,
  timed_out: false,
  ...over,
});

/**
 * The whole operation, as the server performs it: id first, then the outputs
 * computed against the document the id edit produces, then both applied as one
 * batch. Asserting on the result of this is asserting on what the buffer ends
 * up saying, which is the only thing the user sees.
 */
function run_block(md_text: string, cursor_line: number, result: ExecutionResult, mode = "stdout") {
  const lines = md_text.split("\n");
  const block = markdownCodeBlockGet({ md_text, start_line: cursor_line })._unsafeUnwrap();

  const { id, edits: id_edits } = ensure_block_id(lines, block, collect_ids(md_text));
  const with_id = apply_text_edits(md_text, id_edits);
  const relocated = markdownCodeBlockGet({
    md_text: with_id,
    start_line: cursor_line,
  })._unsafeUnwrap();

  const specs = formatter_for(mode)(result);
  const out = output_edits({ md_text: with_id, source: relocated, id, specs });
  if (out.isErr()) return { id, error: out.error, text: md_text };

  return { id, error: undefined, text: apply_text_edits(md_text, [...id_edits, ...out.value]) };
}

const plain = `# Title

\`\`\`python
print("hi")
\`\`\`

Some prose.
`;

describe("Giving a block an id", () => {
  it("Writes one onto a fence that has none", () => {
    const lines = plain.split("\n");
    const block = markdownCodeBlockGet({ md_text: plain, start_line: 4 })._unsafeUnwrap();
    const { id, edits } = ensure_block_id(lines, block, collect_ids(plain));

    expect(id).toBe("python-1");
    expect(apply_text_edits(plain, edits)).toBe(`# Title

\`\`\`python id=python-1
print("hi")
\`\`\`

Some prose.
`);
  });

  it("Reuses the id the author already wrote, changing nothing", () => {
    const doc = '```js id=greet\nconsole.log(1);\n```\n';
    const block = markdownCodeBlockGet({ md_text: doc, start_line: 2 })._unsafeUnwrap();
    const { id, edits } = ensure_block_id(doc.split("\n"), block, collect_ids(doc));

    expect(id).toBe("greet");
    expect(edits).toEqual([]);
  });

  it("Counts past an id already used elsewhere in the document", () => {
    const doc = '```python id=python-1\nx = 1\n```\n\n```python\ny = 2\n```\n';
    const block = markdownCodeBlockGet({ md_text: doc, start_line: 6 })._unsafeUnwrap();
    const { id } = ensure_block_id(doc.split("\n"), block, collect_ids(doc));

    expect(id).toBe("python-2");
  });

  it("Falls back to `code` for a fence with no language", () => {
    const doc = "```\nsomething\n```\n";
    const block = markdownCodeBlockGet({ md_text: doc, start_line: 2 })._unsafeUnwrap();
    const { id } = ensure_block_id(doc.split("\n"), block, collect_ids(doc));

    expect(id).toBe("code-1");
  });

  it("Keeps the metadata already on the fence", () => {
    const doc = "```python title=demo\nx = 1\n```\n";
    const block = markdownCodeBlockGet({ md_text: doc, start_line: 2 })._unsafeUnwrap();
    const { edits } = ensure_block_id(doc.split("\n"), block, collect_ids(doc));

    expect(apply_text_edits(doc, edits)).toBe("```python title=demo id=python-1\nx = 1\n```\n");
  });

  it("Puts the id before the carriage return in a CRLF document", () => {
    const doc = "```python\r\nx = 1\r\n```\r\n";
    const block = markdownCodeBlockGet({ md_text: doc, start_line: 2 })._unsafeUnwrap();
    const { edits } = ensure_block_id(doc.split("\n"), block, collect_ids(doc));

    expect(apply_text_edits(doc, edits)).toBe("```python id=python-1\r\nx = 1\r\n```\r\n");
  });
});

describe("Writing the output back", () => {
  it("Adds an id and an output block on the first run", () => {
    const { text } = run_block(plain, 4, ran({ stdout: "hi\n" }));

    expect(text).toBe(`# Title

\`\`\`python id=python-1
print("hi")
\`\`\`

\`\`\`text output-of=python-1
hi
\`\`\`

Some prose.
`);
  });

  it("Replaces the same block on a second run rather than adding another", () => {
    const once = run_block(plain, 4, ran({ stdout: "hi\n" })).text;
    const twice = run_block(once, 4, ran({ stdout: "bye\n" })).text;

    expect(twice).toBe(once.replace("\nhi\n", "\nbye\n"));
    // The structural claim the text above only implies.
    const outputs = twice.split("output-of=python-1").length - 1;
    expect(outputs).toBe(1);
  });

  it("Finds its block again after the author has moved it", () => {
    const doc = `\`\`\`text output-of=greet
stale
\`\`\`

prose in between

\`\`\`python id=greet
print("fresh")
\`\`\`
`;
    const { text } = run_block(doc, 8, ran({ stdout: "fresh\n" }));

    expect(text.startsWith("```text output-of=greet\nfresh\n```")).toBe(true);
    expect(text).not.toContain("stale");
  });

  it("Keeps the indent of a block nested in a list item", () => {
    const doc = `- a step

  \`\`\`python
  print("hi")
  \`\`\`
`;
    const { text } = run_block(doc, 4, ran({ stdout: "hi\n" }));

    expect(text).toBe(`- a step

  \`\`\`python id=python-1
  print("hi")
  \`\`\`

  \`\`\`text output-of=python-1
  hi
  \`\`\`
`);
    // Still one list item, with the output block inside it rather than after.
    const block = markdownCodeBlockGet({ md_text: text, start_line: 7 })._unsafeUnwrap();
    expect(block.indent).toBe(2);
  });

  it("Appends when the source block ends a file with no trailing newline", () => {
    const doc = '```python\nprint("hi")\n```';
    const { text } = run_block(doc, 2, ran({ stdout: "hi\n" }));

    expect(text).toBe('```python id=python-1\nprint("hi")\n```\n\n```text output-of=python-1\nhi\n```');
  });

  it("Grows the fence when the output would otherwise close it", () => {
    const { text } = run_block(plain, 4, ran({ stdout: "```\nnested\n```\n" }));
    const block = markdownCodeBlockGet({ md_text: text, start_line: 7 })._unsafeUnwrap();

    expect(block.fence_length).toBe(4);
    expect(block.value).toBe("```\nnested\n```");
  });

  it("Writes an empty block when the program printed nothing", () => {
    const { text } = run_block(plain, 4, ran());
    const block = markdownCodeBlockGet({ md_text: text, start_line: 7 })._unsafeUnwrap();

    expect(block.value).toBe("");
    expect(meta_string(parse_meta(block.meta), "output-of")).toBe("python-1");
  });

  it("Refuses a source block that is never closed", () => {
    const { error } = run_block('```python\nprint("hi")\n', 2, ran({ stdout: "hi\n" }));
    expect(error).toContain("never closed");
  });
});

describe("Choosing what to write", () => {
  const failure = ran({ stdout: "partial\n", stderr: "Traceback: boom\n", exit_code: 1 });

  it("Writes stdout alone when the run succeeded", () => {
    expect(OUTPUT_FORMATTERS.stdout!(ran({ stdout: "hi\n" }))).toEqual([
      { lang: "text", attrs: {}, text: "hi" },
    ]);
  });

  it("Writes the traceback and exit code when it failed", () => {
    const { text } = run_block(plain, 4, failure);

    expect(text).toContain("```text output-of=python-1\n[exit 1]\nTraceback: boom\npartial\n```");
  });

  it("Says so when the run timed out", () => {
    const specs = OUTPUT_FORMATTERS.stdout!(ran({ timed_out: true, exit_code: null }));
    expect(specs[0]!.text).toContain("[timed out]");
  });

  it("Writes both streams under `combined`, even on success", () => {
    const specs = OUTPUT_FORMATTERS.combined!(ran({ stdout: "out\n", stderr: "warn\n" }));
    expect(specs).toEqual([{ lang: "text", attrs: {}, text: "out\nwarn" }]);
  });

  // The reason `OutputFormatter` returns a list: a mode wanting two blocks is a
  // table entry, and the edit machinery needs no changes to serve it.
  it("Writes two linked blocks under `separate`", () => {
    const { text } = run_block(plain, 4, failure, "separate");

    expect(text).toBe(`# Title

\`\`\`python id=python-1
print("hi")
\`\`\`

\`\`\`text output-of=python-1 stream=stdout
partial
\`\`\`

\`\`\`text output-of=python-1 stream=stderr
Traceback: boom
[exit 1]
\`\`\`

Some prose.
`);
  });

  it("Updates each stream's own block on a re-run", () => {
    const once = run_block(plain, 4, failure, "separate").text;
    const twice = run_block(once, 4, ran({ stdout: "fixed\n" }), "separate").text;

    expect(twice).toContain("output-of=python-1 stream=stdout\nfixed\n");
    // The stderr block is emptied rather than left saying something stale.
    expect(twice).toContain("output-of=python-1 stream=stderr\n```");
    expect(twice).not.toContain("Traceback");
  });

  it("Falls back to the default for a mode that does not exist", () => {
    expect(formatter_for("nonsense")).toBe(OUTPUT_FORMATTERS.stdout);
    expect(formatter_for(undefined)).toBe(OUTPUT_FORMATTERS.stdout);
  });
});

describe("Finding a result block", () => {
  const doc = `\`\`\`python id=a
x
\`\`\`

\`\`\`text output-of=a stream=stdout
one
\`\`\`

\`\`\`text output-of=a stream=stderr
two
\`\`\`
`;

  it("Distinguishes two blocks that differ only by an attribute", () => {
    expect(find_output_block(doc, "a", { stream: "stdout" })!.value).toBe("one");
    expect(find_output_block(doc, "a", { stream: "stderr" })!.value).toBe("two");
  });

  it("Has nothing for an id no block claims", () => {
    expect(find_output_block(doc, "b")).toBeUndefined();
  });

  it("Collects every id in the document", () => {
    expect(collect_ids(doc)).toEqual(new Set(["a"]));
  });
});
