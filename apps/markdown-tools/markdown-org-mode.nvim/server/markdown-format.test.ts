import { describe, expect, it } from "vitest";
import { formatMarkdown } from "./markdown-format.ts";

/** The formatted text, so a case reads as before and after. */
async function formatted(
  md_text: string,
  prose_wrap?: "preserve" | "always" | "never",
): Promise<string> {
  return (await formatMarkdown(md_text, prose_wrap))._unsafeUnwrap();
}

describe("Formatting markdown", () => {
  it("Lays a table out", async () => {
    expect(await formatted("| a | b |\n|-|-|\n| 1 | 2 |\n")).toBe(
      "| a   | b   |\n| --- | --- |\n| 1   | 2   |\n",
    );
  });

  it("Reflows a paragraph to the print width", async () => {
    const long = `${"word ".repeat(30).trim()}\n`;
    const wrapped = await formatted(long);
    expect(wrapped).not.toBe(long);
    expect(wrapped.split("\n").every((line) => line.length <= 80)).toBe(true);
  });

  it("Leaves every break alone when asked to preserve", async () => {
    const long = `${"word ".repeat(30).trim()}\n`;
    expect(await formatted(long, "preserve")).toBe(long);
  });
});

// Prettier reads `[!NOTE]` as ordinary text, so without the printer in
// ./markdown-format.ts the break after the marker is free to collapse.
describe("Callout markers", () => {
  it("Keeps a marker on its own line", async () => {
    expect(await formatted("> [!NOTE]\n> Body.\n")).toBe("> [!NOTE]\n> Body.\n");
  });

  it("Keeps a marker on its own line while the body reflows under it", async () => {
    const wrapped = await formatted(`> [!NOTE]\n> ${"word ".repeat(30).trim()}\n`);
    expect(wrapped.startsWith("> [!NOTE]\n> word word")).toBe(true);
    expect(wrapped.split("\n").length).toBeGreaterThan(2);
  });

  it("Accepts a lowercase type", async () => {
    expect(await formatted("> [!note]\n> Body.\n")).toBe("> [!note]\n> Body.\n");
  });

  it("Accepts a type this server would write but GitHub does not know", async () => {
    expect(await formatted("> [!custom]\n> Body.\n")).toBe("> [!custom]\n> Body.\n");
  });

  it("Accepts an Obsidian fold suffix", async () => {
    expect(await formatted("> [!warning]-\n> Body.\n")).toBe("> [!warning]-\n> Body.\n");
  });

  it("Leaves a title on the marker line where the author put it", async () => {
    expect(await formatted("> [!TIP] With a title\n> Body.\n")).toBe(
      "> [!TIP] With a title\n> Body.\n",
    );
  });

  it("Lays out a table inside a callout", async () => {
    expect(await formatted("> [!TIP]\n>\n> | a | b |\n> |-|-|\n> | 1 | 2 |\n")).toBe(
      "> [!TIP]\n>\n> | a   | b   |\n> | --- | --- |\n> | 1   | 2   |\n",
    );
  });

  // The pin is specific: anything that is not a marker reflows like the prose
  // it is, which is what stops the printer from freezing ordinary quotations.
  it("Does not pin a break in an ordinary quotation", async () => {
    expect(await formatted("> Not a callout.\n> Second line.\n")).toBe(
      "> Not a callout. Second line.\n",
    );
  });

  it("Does not pin a break after a bracketed word that is not a marker", async () => {
    expect(await formatted("> [!not a marker]\n> Body.\n")).toBe("> [!not a marker] Body.\n");
  });

  it("Holds the marker line when wrapping is turned off entirely", async () => {
    const joined = await formatted(`> [!NOTE]\n> ${"word ".repeat(30).trim()}\n`, "never");
    expect(joined.startsWith("> [!NOTE]\n> word")).toBe(true);
  });

  // A title is read to the end of the marker line, so letting the body reflow
  // up into it would change what the title says.
  it("Does not let the body reflow up into a title", async () => {
    expect(await formatted("> [!TIP] Title\n> Body text here.\n")).toBe(
      "> [!TIP] Title\n> Body text here.\n",
    );
  });

  it("Reflows the body under a title without touching the title", async () => {
    const wrapped = await formatted(`> [!TIP] Title\n> ${"word ".repeat(30).trim()}\n`);
    expect(wrapped.startsWith("> [!TIP] Title\n> word word")).toBe(true);
  });

  it("Is idempotent over a callout", async () => {
    const once = await formatted("> [!NOTE]\n> Body.\n> More.\n");
    expect(await formatted(once)).toBe(once);
  });
});
