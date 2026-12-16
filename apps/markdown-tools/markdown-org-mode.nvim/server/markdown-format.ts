// Prettier for markdown, without losing this server's callouts.
//
// Prettier reads `> [!NOTE]` as ordinary text, so the break after the marker is
// collapsible whitespace and reflowing the paragraph - the default here - pulls
// the marker onto the body. The printer below pins that break, and only it.

import { doc, format, type AstPath, type Printer } from "prettier";
import * as markdown from "prettier/plugins/markdown";
import { err, ok, type Result } from "neverthrow";
import { currentLanguage, type Language } from "./parse/document.ts";

/**
 * A callout marker as a whole word - prettier has already split off any title.
 *
 * Case and the `-`/`+` fold suffix are accepted, as in ./markdown-admonition.ts.
 */
const CALLOUT_MARKER = /^\[![A-Za-z]+\][-+]?$/;

/** Prettier's markdown AST is not published, so only the parts read here are named. */
interface MarkdownNode {
  type: string;
  value?: string;
  /** On a `linkReference`: the text between its brackets. */
  label?: string;
  children?: MarkdownNode[];
}

/** The same marker as prettier's MDX parser hands it over: a reference's label. */
const CALLOUT_LABEL = /^![A-Za-z]+$/;

/**
 * Whether `path` is the break ending a callout's marker line.
 *
 * Only the first break of the first sentence of a blockquote's first paragraph,
 * which is what closes `[!TIP]` or its to-end-of-line title. Later breaks are
 * prose, free to reflow.
 */
function isCalloutMarkerLineBreak(path: AstPath<MarkdownNode>): boolean {
  const node = path.node;
  if (node.type !== "whitespace" || !node.value?.includes("\n")) return false;

  const sentence = path.getParentNode(0) as MarkdownNode | null;
  const paragraph = path.getParentNode(1) as MarkdownNode | null;
  const blockquote = path.getParentNode(2) as MarkdownNode | null;
  if (sentence?.type !== "sentence") return false;
  if (paragraph?.type !== "paragraph") return false;
  if (blockquote?.type !== "blockquote" || blockquote.children?.[0] !== paragraph) return false;

  const children = sentence.children ?? [];
  const first = paragraph.children?.[0];
  // Prettier's Markdown parser leaves `[!NOTE]` as the first word of the first
  // sentence. Its MDX parser reads the same brackets as a shortcut reference,
  // so there the marker is a node of its own and the sentence after it opens
  // with the break.
  const marked =
    first === sentence
      ? CALLOUT_MARKER.test(children[0]?.value ?? "")
      : first?.type === "linkReference" &&
        CALLOUT_LABEL.test(first.label ?? "") &&
        paragraph.children?.[1] === sentence;
  if (!marked) return false;
  return children.find((child) => child.value?.includes("\n")) === node;
}

const mdast: Printer<MarkdownNode> = {
  ...markdown.printers.mdast,
  print(path, options, print, args) {
    if (isCalloutMarkerLineBreak(path)) return doc.builders.hardline;
    return markdown.printers.mdast.print(path, options, print, args);
  },
};

/** Prettier's own markdown support, with the callout marker break pinned. */
const CALLOUT_PLUGIN = { ...markdown, printers: { mdast } };

/**
 * `md_text` as prettier writes it, with callout markers left on their own line.
 *
 * `prose_wrap` defaults to reflowing paragraphs to prettier's print width, the
 * case the printer above exists for; `"preserve"` keeps every break as it was.
 * Errors carry prettier's own message.
 */
export async function formatMarkdown(
  md_text: string,
  prose_wrap: "preserve" | "always" | "never" = "always",
  language: Language = currentLanguage(),
): Promise<Result<string, string>> {
  try {
    return ok(
      await format(md_text, {
        // Prettier's `mdx` parser is its markdown one taught to leave JSX and
        // expressions alone; under `markdown` a component's indentation is
        // read as a code block and rewritten.
        parser: language === "mdx" ? "mdx" : "markdown",
        proseWrap: prose_wrap,
        plugins: [CALLOUT_PLUGIN],
      }),
    );
  } catch (error) {
    return err(error instanceof Error ? error.message : String(error));
  }
}
