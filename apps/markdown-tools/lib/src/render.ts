import type { Plugin } from "rolldown";

import { transform } from "@solidjs/compiler";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { rolldown } from "rolldown";

interface RenderJsToHtmlInput {
  /**
   * Directory that relative imports in `source` will resolve from
   *
   * Typically the folder of the MDX file the JavaScript was compiled from.
   *
   * Defaults to the working directory.
   */
  baseDir?: string;
  /** JavaScript with Solid JSX left in place, whose default export is the page. */
  source: string;
}

/** Id of the generated module that renders the page and exports the HTML. */
const ENTRY_ID = "\0markdown-tools:render-entry";

/** Module that MDX output imports its component provider from. */
const PROVIDER_SOURCE = "solid-mdx";

/** Packages that must come from this library to ensure only Solid runtime loads. */
const SOLID_RUNTIME = /^(?:solid-js|@solidjs\/)/u;

const JSX_FILE = /\.[jt]sx$/u;

/**
 * Returns the module which provides a map from HTML element to JSX component
 *
 * Note this is `.tsx` when running from source and `.mjs` once built.
 *
 * @returns Absolute path of the provider module.
 */
const findProviderModule = (): string =>
  path.join(
    import.meta.dirname,
    import.meta.filename.endsWith(".ts")
      ? "mdx-components.tsx"
      : "mdx-components.mjs",
  );

/**
 * Build the Rolldown plugin which compiles JSX for server rendering.
 *
 * The plugin feeds `source` in as a module, points Solid and MDX imports at this
 * library, and compiles JSX for server rendering.
 *
 * @param contentId - Module id that `source` is loaded under.
 * @param source - The JavaScript to render.
 * @returns The configured plugin.
 */
const createRenderPlugin = (contentId: string, source: string): Plugin => {
  const modules = new Map([
    [contentId, source],
    [
      ENTRY_ID,
      [
        'import { NoHydration, renderToString } from "@solidjs/web";',
        `import Content from ${JSON.stringify(contentId)};`,
        // Static output: without this, dynamic tags carry hydration keys.
        "const page = () => NoHydration({ get children() { return Content({}); } });",
        "export const html = renderToString(page);",
      ].join("\n"),
    ],
  ]);

  return {
    load: (id) => modules.get(id),
    name: "markdown-tools:render",
    async resolveId(specifier) {
      if (modules.has(specifier)) {
        return specifier;
      }
      if (specifier === PROVIDER_SOURCE) {
        return findProviderModule();
      }

      const resolved = SOLID_RUNTIME.test(specifier)
        ? await this.resolve(specifier, import.meta.filename, {
            skipSelf: true,
          })
        : undefined;

      return resolved;
    },
    transform: (code, id) =>
      JSX_FILE.test(id) && !id.includes("node_modules")
        ? transform(code, { filename: id, generate: "ssr", hydratable: false })
            .code
        : undefined,
  };
};

/**
 * Bundle `source` and dependents into a module
 *
 * This bundles `source` and everything it imports into one self-contained module
 * that exports the rendered page as `html`.
 *
 * @param input - The JavaScript to render and where its imports resolve from.
 * @returns The bundled module code.
 */
const bundle = async (input: RenderJsToHtmlInput): Promise<string> => {
  const contentId = path.resolve(input.baseDir ?? ".", "mdx-content.jsx");
  const build = await rolldown({
    input: ENTRY_ID,
    logLevel: "silent",
    platform: "node",
    plugins: [createRenderPlugin(contentId, input.source)],
  });

  try {
    const { output } = await build.generate({
      codeSplitting: false,
      format: "esm",
    });

    return output[0].code;
  } finally {
    await build.close();
  }
};

/**
 * Check that an imported bundle exports the rendered page.
 *
 * @param value - The namespace of the imported bundle.
 * @returns Whether `value` carries the HTML string.
 */
const hasHtml = (value: unknown): value is { html: string } =>
  typeof value === "object" &&
  value !== null &&
  "html" in value &&
  typeof value.html === "string";

/**
 * Render JavaScript compiled from MDX (with Solid JSX left in place) to HTML.
 *
 * @param input - The JavaScript to render and where its imports resolve from.
 * @returns The HTML of the rendered page.
 */
const renderJsToHtml = async (input: RenderJsToHtmlInput): Promise<string> => {
  const code = await bundle(input);
  const directory = await mkdtemp(path.join(tmpdir(), "markdown-tools-"));

  try {
    const file = path.join(directory, "render.mjs");
    await writeFile(file, code);
    const rendered: unknown = await import(pathToFileURL(file).href);
    if (!hasHtml(rendered)) {
      throw new TypeError("The rendered bundle did not export its HTML.");
    }

    return rendered.html;
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
};

export { renderJsToHtml };
export type { RenderJsToHtmlInput };
