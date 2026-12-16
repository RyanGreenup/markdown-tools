/** Paths, uris, and which files count as documents. */

import { posix } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Extensions read as Markdown or one of its supersets. */
export const DOCUMENT_EXTENSIONS = [".md", ".mdx", ".markdown", ".mdoc", ".rmd", ".qmd"] as const;

/** Extensions a relative `import` may leave off, in the order a bundler tries them. */
export const MODULE_EXTENSIONS = [
  ".tsx",
  ".ts",
  ".jsx",
  ".js",
  ".mjs",
  ".mdx",
  ".md",
  ".json",
] as const;

/** Whether `path` is a document the server parses, as opposed to an asset. */
export function isDocument(path: string): boolean {
  const extension = posix.extname(path).toLowerCase();
  return (DOCUMENT_EXTENSIONS as readonly string[]).includes(extension);
}

/** The path of a `file:` uri, or undefined for any other scheme. */
export function uriToPath(uri: string): string | undefined {
  if (!uri.startsWith("file:")) return undefined;
  try {
    return fileURLToPath(uri);
  } catch {
    return undefined;
  }
}

export function pathToUri(path: string): string {
  return pathToFileURL(path).href;
}

/** `path` without its extension, when that extension is one of `extensions`. */
export function withoutExtension(path: string, extensions: readonly string[]): string {
  const extension = posix.extname(path);
  return extensions.includes(extension.toLowerCase())
    ? path.slice(0, path.length - extension.length)
    : path;
}
