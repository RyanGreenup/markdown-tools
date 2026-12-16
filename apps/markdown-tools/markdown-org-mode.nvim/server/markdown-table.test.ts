import { describe, expect, it } from "vitest";
import { apply_text_edits } from "./markdown-edits.ts";
import {
  isInTable,
  markdownTableCreateEdits,
  markdownTableFormatEdits,
  markdownTableInsertColumnEdits,
  markdownTableInsertRowEdits,
} from "./markdown-table.ts";

const document = `# Tables

| name | qty | cost |
|---|---|---|
| apple | 1 | 2.00 |
| banana | 22 | 30.00 |

Prose after.
`;

/** The document with the table formatted, so a case reads as before and after. */
async function formatted(md_text: string, start_line: number): Promise<string> {
  const edits = await markdownTableFormatEdits({ md_text, start_line });
  return apply_text_edits(md_text, edits._unsafeUnwrap());
}

describe("Finding the table to format", () => {
  it("Formats the table when the cursor is on its header", async () => {
    expect(await formatted(document, 3)).toContain("| name   | qty | cost  |");
  });

  it("Formats the table when the cursor is on its delimiter row", async () => {
    expect(await formatted(document, 4)).toContain("| name   | qty | cost  |");
  });

  it("Formats the table when the cursor is on its last row", async () => {
    expect(await formatted(document, 6)).toContain("| name   | qty | cost  |");
  });

  it("Refuses when the cursor is on prose above the table", async () => {
    expect((await markdownTableFormatEdits({ md_text: document, start_line: 1 }))._unsafeUnwrapErr()).toBe(
      "Line 1 is not in a table",
    );
  });

  it("Refuses when the cursor is on prose below the table", async () => {
    expect((await markdownTableFormatEdits({ md_text: document, start_line: 8 }))._unsafeUnwrapErr()).toBe(
      "Line 8 is not in a table",
    );
  });

  it("Refuses a line number below one", async () => {
    expect((await markdownTableFormatEdits({ md_text: document, start_line: 0 }))._unsafeUnwrapErr()).toBe(
      "Line number must be >= 1, note the first line is 1, not 0 as the AST uses a 1-index",
    );
  });
});

describe("Laying the table out", () => {
  it("Pads every cell to the widest in its column", async () => {
    expect(await formatted(document, 3)).toBe(`# Tables

| name   | qty | cost  |
| ------ | --- | ----- |
| apple  | 1   | 2.00  |
| banana | 22  | 30.00 |

Prose after.
`);
  });

  it("Leaves the prose around the table alone", async () => {
    const out = await formatted(document, 3);
    expect(out.startsWith("# Tables\n")).toBe(true);
    expect(out.endsWith("\nProse after.\n")).toBe(true);
  });

  it("Widens a column narrower than three characters", async () => {
    expect(await formatted("| a | b |\n|-|-|\n| 1 | 2 |\n", 1)).toBe(
      "| a   | b   |\n| --- | --- |\n| 1   | 2   |\n",
    );
  });

  it("Returns no edits for a table that is already formatted", async () => {
    const tidy = "| a   | b   |\n| --- | --- |\n| 1   | 2   |\n";
    expect((await markdownTableFormatEdits({ md_text: tidy, start_line: 1 }))._unsafeUnwrap()).toEqual([]);
  });

  it("Is idempotent", async () => {
    const once = await formatted(document, 3);
    expect(await formatted(once, 3)).toBe(once);
  });

  it("Does not add a trailing newline to a table that ends the file", async () => {
    expect(await formatted("| a | b |\n|-|-|\n| 1 | 2 |", 1)).toBe(
      "| a   | b   |\n| --- | --- |\n| 1   | 2   |",
    );
  });
});

describe("Alignment markers", () => {
  const aligned = "| a | b | c | d |\n|:--|--:|:-:|---|\n| 1 | 2 | 3 | 4 |\n";

  it("Rebuilds the delimiter row to carry each column's marker", async () => {
    expect(await formatted(aligned, 1)).toContain("| :-- | --: | :-: | --- |");
  });

  it("Pads a left aligned column on the right", async () => {
    expect(await formatted("| head |\n|:---|\n| x |\n", 1)).toContain("| x    |");
  });

  it("Pads a right aligned column on the left", async () => {
    expect(await formatted("| head |\n|---:|\n| x |\n", 1)).toContain("|    x |");
  });

  it("Splits the slack for a centred column, odd space on the right", async () => {
    expect(await formatted("| head |\n|:--:|\n| x |\n", 1)).toContain("|  x   |");
  });
});

describe("Ragged rows", () => {
  it("Leaves a row with fewer cells than the header short", async () => {
    expect(await formatted("| a | b | c |\n|-|-|-|\n| 1 |\n", 1)).toBe(
      "| a   | b   | c   |\n| --- | --- | --- |\n| 1   |\n",
    );
  });

  it("Keeps the extra cells of a row longer than the header", async () => {
    expect(await formatted("| a | b |\n|-|-|\n| 1 | 2 | 3 |\n", 1)).toBe(
      "| a   | b   |\n| --- | --- |\n| 1   | 2   | 3   |\n",
    );
  });

  it("Keeps an empty cell empty", async () => {
    expect(await formatted("| a | b |\n|-|-|\n| 1 |  |\n", 1)).toBe(
      "| a   | b   |\n| --- | --- |\n| 1   |     |\n",
    );
  });
});

describe("Keeping what the line already carries", () => {
  it("Keeps the indentation of a table inside a list item", async () => {
    expect(await formatted("- item\n\n  | a | b |\n  |-|-|\n  | 1 | 2 |\n", 3)).toBe(
      "- item\n\n  | a   | b   |\n  | --- | --- |\n  | 1   | 2   |\n",
    );
  });

  it("Keeps the quote markers of a table inside an admonition", async () => {
    expect(await formatted("> [!NOTE]\n> | a | b |\n> |-|-|\n> | 1 | 2 |\n", 2)).toBe(
      "> [!NOTE]\n> | a   | b   |\n> | --- | --- |\n> | 1   | 2   |\n",
    );
  });
});

// The reason the table is not re-serialized from the AST. Each of these comes
// back changed, or not at all, if the node is handed to mdast-util-to-markdown.
describe("Cell text survives untouched", () => {
  it("Keeps a wikilink", async () => {
    expect(await formatted("| a | b |\n|-|-|\n| [[Page]] | 2 |\n", 1)).toContain("| [[Page]] | 2   |");
  });

  it("Keeps inline math", async () => {
    expect(await formatted("| a | b |\n|-|-|\n| $x^2$ | 2 |\n", 1)).toContain("| $x^2$ | 2   |");
  });

  it("Keeps an underscore emphasis marker rather than normalising it", async () => {
    expect(await formatted("| a | b |\n|-|-|\n| _em_ | 2 |\n", 1)).toContain("| _em_ | 2   |");
  });

  it("Keeps ASCII quotes, dashes and ellipses out of smart punctuation's hands", async () => {
    expect(await formatted('| a | b |\n|-|-|\n| "q" -- e... | 2 |\n', 1)).toContain('| "q" -- e... |');
  });

  it("Keeps an escaped pipe inside a code span", async () => {
    expect(await formatted("| a | b |\n|-|-|\n| `x\\|y` | 2 |\n", 1)).toContain("| `x\\|y` | 2   |");
  });

  it("Keeps a superscript, which has no serializer at all", async () => {
    expect(await formatted("| a | b |\n|-|-|\n| x^2^ | 2 |\n", 1)).toContain("| x^2^ | 2   |");
  });
});

const grid = `| name | qty |
| ---- | --- |
| a    | 1   |
| b    | 2   |
`;

/** The document with a column inserted after the cursor's, as before and after. */
async function inserted_column(
  md_text: string,
  start_line: number,
  character: number,
): Promise<string> {
  const edits = await markdownTableInsertColumnEdits({ md_text, start_line, character });
  return apply_text_edits(md_text, edits._unsafeUnwrap());
}

/** The document with a row inserted below the cursor's, as before and after. */
async function inserted_row(md_text: string, start_line: number): Promise<string> {
  const edits = await markdownTableInsertRowEdits({ md_text, start_line });
  return apply_text_edits(md_text, edits._unsafeUnwrap());
}

describe("Inserting a column", () => {
  it("Puts it after the column the cursor is in", async () => {
    expect(await inserted_column(grid, 1, 3)).toBe(`| name |     | qty |
| ---- | --- | --- |
| a    |     | 1   |
| b    |     | 2   |
`);
  });

  it("Appends when the cursor is in the last column", async () => {
    expect(await inserted_column(grid, 3, 9)).toBe(`| name | qty |     |
| ---- | --- | --- |
| a    | 1   |     |
| b    | 2   |     |
`);
  });

  it("Treats a cursor left of the first pipe as the first column", async () => {
    expect(await inserted_column(grid, 1, 0)).toBe(await inserted_column(grid, 1, 3));
  });

  it("Treats a cursor past the last pipe as the last column", async () => {
    expect(await inserted_column(grid, 1, 99)).toBe(await inserted_column(grid, 3, 9));
  });

  it("Reads the columns off the header when the cursor is on the delimiter row", async () => {
    expect(await inserted_column(grid, 2, 3)).toBe(await inserted_column(grid, 1, 3));
  });

  it("Keeps the alignment of the columns either side, leaving the new one unaligned", async () => {
    const aligned = "| a | b | c |\n| :-- | --: | :-: |\n| 1 | 2 | 3 |\n";
    expect(await inserted_column(aligned, 1, 2)).toBe(
      "| a   |     |   b |  c  |\n| :-- | --- | --: | :-: |\n| 1   |     |   2 |  3  |\n",
    );
  });

  it("Fills out a row that stopped short of the cursor's column", async () => {
    expect(await inserted_column("| a | b | c |\n| - | - | - |\n| 1 |\n", 1, 6)).toBe(
      "| a   | b   |     | c   |\n| --- | --- | --- | --- |\n| 1   |     |     |\n",
    );
  });

  it("Moves cell text sideways without rewriting it", async () => {
    const verbatim = "| a | b |\n| - | - |\n| [[Page]] | $x^2$ |\n| _em_ | `x\\|y` |\n";
    expect(await inserted_column(verbatim, 3, 3)).toBe(
      "| a        |     | b      |\n" +
        "| -------- | --- | ------ |\n" +
        "| [[Page]] |     | $x^2$  |\n" +
        "| _em_     |     | `x\\|y` |\n",
    );
  });

  it("Keeps the indentation of a table inside a list item", async () => {
    expect(await inserted_column("- item\n\n  | a | b |\n  | - | - |\n  | 1 | 2 |\n", 3, 4)).toBe(
      "- item\n\n  | a   |     | b   |\n  | --- | --- | --- |\n  | 1   |     | 2   |\n",
    );
  });

  it("Refuses off a table", async () => {
    const refused = await markdownTableInsertColumnEdits({
      md_text: "just prose\n",
      start_line: 1,
      character: 0,
    });
    expect(refused._unsafeUnwrapErr()).toBe("Line 1 is not in a table");
  });
});

describe("Inserting a row", () => {
  it("Puts it below the row the cursor is on", async () => {
    expect(await inserted_row(grid, 3)).toBe(`| name | qty |
| ---- | --- |
| a    | 1   |
|      |     |
| b    | 2   |
`);
  });

  it("Appends when the cursor is on the last row", async () => {
    expect(await inserted_row(grid, 4)).toBe(`| name | qty |
| ---- | --- |
| a    | 1   |
| b    | 2   |
|      |     |
`);
  });

  it("Puts it first in the body when the cursor is on the header", async () => {
    expect(await inserted_row(grid, 1)).toBe(`| name | qty |
| ---- | --- |
|      |     |
| a    | 1   |
| b    | 2   |
`);
  });

  it("Puts it first in the body when the cursor is on the delimiter row", async () => {
    expect(await inserted_row(grid, 2)).toBe(await inserted_row(grid, 1));
  });

  it("Gives a table with no body one", async () => {
    expect(await inserted_row("| a | b |\n| - | - |\n", 1)).toBe(
      "| a   | b   |\n| --- | --- |\n|     |     |\n",
    );
  });

  it("Keeps the alignment markers", async () => {
    const aligned = "| a | b | c |\n| :-- | --: | :-: |\n| 1 | 2 | 3 |\n";
    expect(await inserted_row(aligned, 3)).toBe(
      "| a   |   b |  c  |\n| :-- | --: | :-: |\n| 1   |   2 |  3  |\n|     |     |     |\n",
    );
  });

  it("Keeps the indentation of a table inside a list item", async () => {
    expect(await inserted_row("- item\n\n  | a | b |\n  | - | - |\n  | 1 | 2 |\n", 5)).toBe(
      "- item\n\n  | a   | b   |\n  | --- | --- |\n  | 1   | 2   |\n  |     |     |\n",
    );
  });

  it("Keeps the quote markers of a table inside an admonition", async () => {
    expect(await inserted_row("> [!NOTE]\n> | a | b |\n> | - | - |\n> | 1 | 2 |\n", 4)).toBe(
      "> [!NOTE]\n> | a   | b   |\n> | --- | --- |\n> | 1   | 2   |\n> |     |     |\n",
    );
  });

  it("Refuses off a table", async () => {
    const refused = await markdownTableInsertRowEdits({ md_text: "just prose\n", start_line: 1 });
    expect(refused._unsafeUnwrapErr()).toBe("Line 1 is not in a table");
  });
});

describe("Knowing whether there is a table at all", () => {
  it("Says yes on the header, the delimiter row and a body row", () => {
    expect(isInTable(document, 3)).toBe(true);
    expect(isInTable(document, 4)).toBe(true);
    expect(isInTable(document, 6)).toBe(true);
  });

  it("Says no on the prose above and below", () => {
    expect(isInTable(document, 1)).toBe(false);
    expect(isInTable(document, 8)).toBe(false);
  });

  it("Says no for a line number below one rather than throwing", () => {
    expect(isInTable(document, 0)).toBe(false);
  });

  it("Says yes for a table indented inside a list item", () => {
    expect(isInTable("- item\n\n  | a | b |\n  | - | - |\n  | 1 | 2 |\n", 4)).toBe(true);
  });

  it("Says yes for a table quoted inside an admonition", () => {
    expect(isInTable("> [!NOTE]\n> | a | b |\n> | - | - |\n> | 1 | 2 |\n", 2)).toBe(true);
  });

  it("Agrees with what the operations do, which is the point of it", async () => {
    // Same answer, one parse instead of a prettier run. A disagreement here
    // would mean a menu entry that refuses when chosen, or one never offered.
    for (const line of [1, 3, 4, 6, 8]) {
      const edits = await markdownTableInsertRowEdits({ md_text: document, start_line: line });
      expect(edits.isOk()).toBe(isInTable(document, line));
    }
  });
});

describe("Creating a table", () => {
  /** The document with a table created at `start_line`, so a case reads as before and after. */
  async function created(
    md_text: string,
    start_line: number,
    columns: number,
    rows: number,
  ): Promise<string> {
    const insertion = await markdownTableCreateEdits({ md_text, start_line, columns, rows });
    return apply_text_edits(md_text, insertion._unsafeUnwrap().edits);
  }

  it("Writes a header, a delimiter row and the body rows asked for", async () => {
    expect(await created("Prose.\n", 1, 3, 2)).toBe(`|     |     |     |
| --- | --- | --- |
|     |     |     |
|     |     |     |

Prose.
`);
  });

  it("Writes a table with no body rows when asked for none", async () => {
    expect(await created("", 1, 2, 0)).toBe(`|     |     |
| --- | --- |
`);
  });

  it("Puts the cursor in the first header cell", async () => {
    const insertion = await markdownTableCreateEdits({
      md_text: "Prose.\n",
      start_line: 1,
      columns: 3,
      rows: 2,
    });

    expect(insertion._unsafeUnwrap()).toMatchObject({ line: 0, character: 2 });
  });

  it("Leaves nothing for the formatter to do", async () => {
    // The editor reformats the table under the cursor when insert mode is left,
    // and a created table is the one case where that happens before anything has
    // been typed. An edit here would be an undo entry nobody asked for.
    const md_text = await created("Prose.\n", 1, 3, 2);

    expect((await markdownTableFormatEdits({ md_text, start_line: 1 }))._unsafeUnwrap()).toEqual(
      [],
    );
  });

  it("Separates the table from the prose either side of it", async () => {
    expect(await created("Above.\nBelow.\n", 2, 1, 1)).toBe(`Above.

|     |
| --- |
|     |

Below.
`);
  });

  it("Adds no blank line where the cursor is already on one", async () => {
    expect(await created("Above.\n\nBelow.\n", 2, 1, 0)).toBe(`Above.

|     |
| --- |

Below.
`);
  });

  it("Nests the table in the list item the cursor is in", async () => {
    // Below the item and indented to its content column, which needs no blank
    // lines: the dedent after the table is what ends it.
    expect(await created("- one\n- two\n", 1, 2, 1)).toBe(`- one
  |     |     |
  | --- | --- |
  |     |     |
- two
`);
  });

  it("Puts the cursor in the first cell of a nested table", async () => {
    const insertion = await markdownTableCreateEdits({
      md_text: "- one\n",
      start_line: 1,
      columns: 2,
      rows: 1,
    });

    expect(insertion._unsafeUnwrap()).toMatchObject({ line: 1, character: 4 });
  });

  it("Writes the table above the line the cursor is on", async () => {
    expect(await created("Prose.", 1, 1, 1)).toBe(`|     |
| --- |
|     |

Prose.`);
  });

  it("Writes a table past the end of a file with no trailing newline", async () => {
    // `insert_edit` has to write the missing newline in front of the table there,
    // which moves the header one line further down than it was asked for.
    const insertion = await markdownTableCreateEdits({
      md_text: "Prose.",
      start_line: 2,
      columns: 1,
      rows: 1,
    });

    expect(apply_text_edits("Prose.", insertion._unsafeUnwrap().edits)).toBe(`Prose.

|     |
| --- |
|     |`);
    expect(insertion._unsafeUnwrap()).toMatchObject({ line: 2, character: 2 });
  });

  it("Refuses when the cursor is already in a table", async () => {
    expect(
      (
        await markdownTableCreateEdits({ md_text: document, start_line: 4, columns: 2, rows: 1 })
      )._unsafeUnwrapErr(),
    ).toBe("Line 4 is already in a table");
  });

  it("Refuses a table with no columns", async () => {
    expect(
      (
        await markdownTableCreateEdits({ md_text: "Prose.\n", start_line: 1, columns: 0, rows: 1 })
      )._unsafeUnwrapErr(),
    ).toBe("Table columns must be a whole number between 1 and 64");
  });

  it("Refuses a fractional row count", async () => {
    expect(
      (
        await markdownTableCreateEdits({
          md_text: "Prose.\n",
          start_line: 1,
          columns: 2,
          rows: 1.5,
        })
      )._unsafeUnwrapErr(),
    ).toBe("Table rows must be a whole number between 0 and 1000");
  });

  it("Refuses a line number below one", async () => {
    expect(
      (
        await markdownTableCreateEdits({ md_text: "Prose.\n", start_line: 0, columns: 2, rows: 1 })
      )._unsafeUnwrapErr(),
    ).toBe("Line number must be >= 1, note the first line is 1, not 0 as the AST uses a 1-index");
  });
});
