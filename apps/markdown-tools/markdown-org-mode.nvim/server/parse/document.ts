/**
 * The one place a document is turned into a tree.
 *
 * Markdown and MDX share every command and every language feature, so nothing
 * outside this file chooses a parser: callers say which language the text is
 * in and get an mdast back either way.
 *
 * MDX is the fragile half. satteri refuses a document outright on its first
 * syntax error, and a half-typed tag or expression is a syntax error, so a
 * document being edited is refused most of the time. Refusing every command
 * until the JSX balances would make MDX feel worse than Markdown, so a refused
 * document is parsed again as Markdown: the prose, headings, lists and tables
 * the commands act on read the same in both, and only the JSX is seen as text.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import type { Root } from "mdast";
import { markdownToMdast, mdxToMdast } from "satteri";

export type Language = "markdown" | "mdx";

/** Every syntax extension the server reads, for Markdown and MDX alike. */
export const MDAST_FEATURES = {
  frontmatter: true,
  gfm: true,
  math: true,
  directive: true,
  headingAttributes: true,
  smartPunctuation: true,
  subscript: true,
  superscript: true,
  wikilinks: true,
} as const;

/** A syntax error the parser reported, placed the way mdast places nodes. */
export interface ParseError {
  /** 1-indexed line */
  line: number;
  /** 1-indexed column, in UTF-16 code units */
  column: number;
  message: string;
}

export interface ParsedDocument {
  tree: Root;
  /** The language asked for, whichever parser ended up producing the tree. */
  language: Language;
  /** Empty unless MDX was refused and the tree is the Markdown reading of it. */
  errors: ParseError[];
}

const MDX_EXTENSION = /\.mdx$/i;

/**
 * The language of a document, from what the client called it and where it
 * lives.
 *
 * The extension is consulted as well as the id because clients disagree on
 * the id: Neovim alone knows `.mdx` as `mdx`, `markdown.mdx` or `markdown`
 * depending on which plugin spoke last.
 */
export function languageOf(uri: string, language_id?: string): Language {
  if (language_id !== undefined && language_id.split(".").includes("mdx")) return "mdx";
  // A query or fragment can follow the path in a uri, and neither is part of
  // the file name.
  const path = uri.replace(/[?#].*$/, "");
  return MDX_EXTENSION.test(path) ? "mdx" : "markdown";
}

/** satteri words an MDX error as `line:column: reason`, and offers no other form. */
const ERROR_LOCATION = /^(\d+):(\d+):\s*/;

function parse_error(thrown: unknown): ParseError {
  const raw = thrown instanceof Error ? thrown.message : String(thrown);
  const located = ERROR_LOCATION.exec(raw);
  if (located === null) return { line: 1, column: 1, message: raw };
  return {
    line: Number(located[1]),
    column: Number(located[2]),
    message: raw.slice(located[0].length),
  };
}

/**
 * The language of the document the current request is about.
 *
 * Every command reaches the parser through several layers that only pass text
 * along, and a language handed down each of them would be a parameter on some
 * sixty functions that do nothing with it. The server instead names the
 * language once, around the whole request, and the parser reads it here.
 */
const ambient_language = new AsyncLocalStorage<Language>();

/** Run `run` with `language` as the language of every parse it does not name one for. */
export function withLanguage<T>(language: Language, run: () => T): T {
  return ambient_language.run(language, run);
}

/** What `currentLanguage` answers outside any `withLanguage`. */
let default_language: Language = "markdown";

/**
 * Change the language assumed outside any `withLanguage`.
 *
 * For a process that deals in one language throughout, which in practice is
 * the test run that repeats every case as MDX. The server never calls it: it
 * names the language of each request instead.
 */
export function setDefaultLanguage(language: Language): void {
  default_language = language;
}

/** The language a parse that names none will use. */
export function currentLanguage(): Language {
  return ambient_language.getStore() ?? default_language;
}

/** Parse `text`, reporting what MDX refused rather than throwing it. */
export function parseDocument(text: string, language: Language = currentLanguage()): ParsedDocument {
  if (language === "mdx") {
    try {
      return { tree: mdxToMdast(text, { features: MDAST_FEATURES }), language, errors: [] };
    } catch (thrown) {
      return {
        tree: markdownToMdast(text, { features: MDAST_FEATURES }),
        language,
        errors: [parse_error(thrown)],
      };
    }
  }
  return { tree: markdownToMdast(text, { features: MDAST_FEATURES }), language, errors: [] };
}

/** The tree alone, for the many callers with no use for the errors. */
export function parseTree(text: string, language: Language = currentLanguage()): Root {
  return parseDocument(text, language).tree;
}
