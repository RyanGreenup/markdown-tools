interface CreateStandaloneHtmlInput {
  /** HTML that becomes the content of `<body>`. */
  body: string;
  /** CSS sources, joined in order into one `<style>` element in the head. */
  css?: readonly string[];
}

/**
 * Escape CSS for inclusion in a `<style>` element
 *
 * This escapes CSS so that a `</style>` inside the CSS cannot end the element early.
 *
 * `\3C ` is the CSS escape for `<`; the trailing space ends the escape.
 *
 * @param css - The CSS to escape.
 * @returns CSS that the browser reads as the same rules.
 */
const escapeStyle = (css: string): string =>
  css.replaceAll(/<(?=\/style)/giu, String.raw`\3C `);

/**
 * Build a standalone HTML document.
 *
 * @param input - The body of the document and the CSS to put in its head.
 * @returns The document, starting at its doctype.
 */
const createStandaloneHtml = (input: CreateStandaloneHtmlInput): string => {
  const css = (input.css ?? []).join("\n");

  return [
    "<!DOCTYPE html>",
    "<html>",
    "<head>",
    '<meta charset="utf-8">',
    ...(css === "" ? [] : [`<style>\n${escapeStyle(css)}\n</style>`]),
    "</head>",
    "<body>",
    input.body,
    "</body>",
    "</html>",
  ].join("\n");
};

export { createStandaloneHtml };
export type { CreateStandaloneHtmlInput };
