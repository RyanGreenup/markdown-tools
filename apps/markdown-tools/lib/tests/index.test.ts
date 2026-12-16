import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  buildTailwindCss,
  createStandaloneHtml,
  renderJsToHtml,
} from "../src/index.js";

vi.setConfig({ testTimeout: 20_000 });

/** Folder holding the component that the sample imports. */
const fixtures = path.join(tmpdir(), `markdown-tools-test-${process.pid}`);

/** The STDOUT of Rust CLI's `render javascript` for its built-in sample. */
const SAMPLE = `/*@jsxRuntime automatic*/
/*@jsxImportSource solid-js*/
import { Counter } from "./Counter";
import { useMDXComponents as _provideComponents } from "solid-mdx";
function _createMdxContent(props) {
    const _components = Object.assign({ h1: "h1" }, _provideComponents(), props.components);
    return <><_components.h1>{"Hello from Sätteri"}</_components.h1>{"\\n"}<Counter start={2} />{"\\n"}<div class="note">{"hi"}</div></>;
}
function MDXContent(props = {}) {
    const { wrapper: MDXLayout } = Object.assign({}, _provideComponents(), props.components);
    return MDXLayout ? <MDXLayout {...props}><_createMdxContent {...props} /></MDXLayout> : _createMdxContent(props);
}
export default MDXContent;
`;

describe("renderJsToHtml", () => {
  beforeAll(async () => {
    await mkdir(fixtures, { recursive: true });
    await writeFile(
      path.join(fixtures, "Counter.jsx"),
      'export const Counter = (props) => <button type="button">Count: {props.start}</button>;\n',
    );
  });

  afterAll(async () => {
    await rm(fixtures, { force: true, recursive: true });
  });

  it("renders markdown elements and imported components", async () => {
    const html = await renderJsToHtml({ baseDir: fixtures, source: SAMPLE });

    expect(html).toBe(
      '<h1>Hello from Sätteri</h1>\n<button type="button">Count: 2</button>\n<div class="note">hi</div>',
    );
  });

  it("rejects when an import cannot be resolved", async () => {
    await expect(
      renderJsToHtml({
        baseDir: fixtures,
        source: 'import "./missing";\nexport default () => "";',
      }),
    ).rejects.toThrow(/missing/u);
  });
});

describe("buildTailwindCss", () => {
  it("generates rules only for the utilities that the HTML uses", async () => {
    const css = await buildTailwindCss({
      html: '<p class="font-bold not-a-utility">hi</p>',
    });

    expect(css).toContain(".font-bold");
    expect(css).not.toContain(".underline");
    expect(css).not.toContain("not-a-utility");
  });

  it("compiles a custom stylesheet", async () => {
    const css = await buildTailwindCss({
      html: '<p class="text-brand">hi</p>',
      stylesheet: '@import "tailwindcss"; @theme { --color-brand: #123456; }',
    });

    expect(css).toContain(".text-brand");
    expect(css).toContain("#123456");
  });
});

describe("createStandaloneHtml", () => {
  it("wraps the body in a document with no style element by default", () => {
    expect(createStandaloneHtml({ body: "<p>hi</p>" })).toBe(
      [
        "<!DOCTYPE html>",
        "<html>",
        "<head>",
        '<meta charset="utf-8">',
        "</head>",
        "<body>",
        "<p>hi</p>",
        "</body>",
        "</html>",
      ].join("\n"),
    );
  });

  it("joins the CSS sources into one style element in the head", () => {
    const html = createStandaloneHtml({
      body: "<p>hi</p>",
      css: ["body { margin: 0; }", "p { color: red; }"],
    });

    expect(html).toContain(
      "<style>\nbody { margin: 0; }\np { color: red; }\n</style>\n</head>",
    );
  });

  it("escapes CSS that would end the style element early", () => {
    const html = createStandaloneHtml({
      body: "",
      css: ['p::after { content: "</STYLE><script>"; }'],
    });

    expect(html).toContain(String.raw`content: "\3C /STYLE><script>";`);
    expect(html.match(/<\/style>/giu)).toHaveLength(1);
  });
});
