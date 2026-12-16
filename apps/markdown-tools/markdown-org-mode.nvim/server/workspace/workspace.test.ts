import { describe, expect, it } from "vitest";
import { apply_text_edits } from "../markdown-edits.ts";
import { isDocument } from "./paths.ts";
import { type Move, renameEdits } from "./rename.ts";
import { type FileTarget, Workspace } from "./workspace.ts";

/** A workspace rooted at `/w` holding `files`, keyed by path relative to it. */
function workspace(files: Record<string, string>): Workspace {
  const built = new Workspace();
  built.setRoots(["/w"]);
  for (const [name, text] of Object.entries(files)) {
    const path = `/w/${name}`;
    if (isDocument(path)) built.setDocument(path, text, path.endsWith(".mdx") ? "mdx" : "markdown");
    else built.addFile(path);
  }
  return built;
}

/** Where the only link of `/w/<from>` leads. */
function target(built: Workspace, from: string): FileTarget {
  const [edge] = built.linksFrom(`/w/${from}`);
  if (edge === undefined) throw new Error(`${from} has no link to a file`);
  return edge.target;
}

/** `files` as they read once `moves` have been applied to their links. */
function after(files: Record<string, string>, moves: Move[]): Record<string, string> {
  const edits = renameEdits(workspace(files), moves);
  return Object.fromEntries(
    Object.entries(files).map(([name, text]) => [
      name,
      apply_text_edits(text, edits.get(`/w/${name}`) ?? []),
    ]),
  );
}

describe("Resolving a destination", () => {
  it("Follows a relative path from the linking document", () => {
    const built = workspace({ "a/one.md": "[x](../b/two.md)", "b/two.md": "" });

    expect(target(built, "a/one.md")).toMatchObject({ path: "/w/b/two.md", via: "relative", exists: true });
  });

  it("Follows a path from the workspace root", () => {
    const built = workspace({ "a/one.md": "[x](/b/two.md)", "b/two.md": "" });

    expect(target(built, "a/one.md")).toMatchObject({ path: "/w/b/two.md", via: "root" });
  });

  it("Supplies an extension the link left off", () => {
    const built = workspace({ "one.md": "[x](two)", "two.mdx": "" });

    expect(target(built, "one.md")).toMatchObject({ path: "/w/two.mdx", suffix: ".mdx" });
  });

  it("Takes a folder to mean its index", () => {
    const built = workspace({ "one.md": "[x](guide/)", "guide/index.md": "" });

    expect(target(built, "one.md")).toMatchObject({ path: "/w/guide/index.md", suffix: "/index.md" });
  });

  it("Decodes an escaped path and keeps the anchor apart", () => {
    const built = workspace({ "one.md": "[x](my%20notes.md?raw#Some-Heading)", "my notes.md": "" });

    expect(target(built, "one.md")).toMatchObject({ path: "/w/my notes.md", anchor: "Some-Heading" });
  });

  it("Takes a bare anchor to mean the document itself", () => {
    const built = workspace({ "one.md": "[x](#top)" });

    expect(target(built, "one.md")).toMatchObject({ path: "/w/one.md", via: "self", anchor: "top" });
  });

  it("Leaves a url alone", () => {
    const built = workspace({ "one.md": "[x](https://example.com/two.md) [y](mailto:a@b.c)" });

    expect(built.linksFrom("/w/one.md")).toEqual([]);
  });

  it("Says so when the file is not there", () => {
    const built = workspace({ "one.md": "[x](missing.md)" });

    expect(target(built, "one.md")).toMatchObject({ path: "/w/missing.md", exists: false });
  });

  it("Finds an asset", () => {
    const built = workspace({ "one.md": "![x](img/cat.png)", "img/cat.png": "" });

    expect(target(built, "one.md")).toMatchObject({ path: "/w/img/cat.png", exists: true });
  });

  it("Finds a module an import names without its extension", () => {
    const built = workspace({ "one.mdx": 'import C from "./ui/card";\n', "ui/card.tsx": "" });

    expect(target(built, "one.mdx")).toMatchObject({ path: "/w/ui/card.tsx", suffix: ".tsx" });
  });

  it("Prefers a route to a path when the site serves one", () => {
    const built = workspace({ "one.md": "[x](/docs/two)", "content/docs/two.mdx": "" });
    built.routes = {
      toFile: (route) => (route === "/docs/two" ? "/w/content/docs/two.mdx" : undefined),
      toRoute: () => undefined,
    };

    expect(target(built, "one.md")).toMatchObject({ path: "/w/content/docs/two.mdx", via: "route" });
  });
});

describe("Resolving a wiki link", () => {
  it("Finds a page by name wherever it lives", () => {
    const built = workspace({ "one.md": "[[Two]]", "deep/down/two.md": "" });

    expect(target(built, "one.md")).toMatchObject({ path: "/w/deep/down/two.md", via: "wiki" });
  });

  it("Prefers the page nearest the top when the name is shared", () => {
    const built = workspace({ "one.md": "[[two]]", "deep/two.md": "", "two.md": "" });

    expect(target(built, "one.md").path).toBe("/w/two.md");
  });

  it("Narrows by folder when the link names one", () => {
    const built = workspace({ "one.md": "[[deep/two]]", "deep/two.md": "", "two.md": "" });

    expect(target(built, "one.md").path).toBe("/w/deep/two.md");
  });

  it("Keeps the heading apart from the page", () => {
    const built = workspace({ "one.md": "[[two#Some Heading|shown]]", "two.md": "# Some Heading" });
    const found = target(built, "one.md");

    expect(built.heading(found.path, found.anchor ?? "")?.text).toBe("Some Heading");
  });
});

describe("Finding what links to a file", () => {
  it("Lists every link leading to it", () => {
    const built = workspace({
      "one.md": "[x](two.md) and [[two]]",
      "three.md": "[y](./two.md#part)",
      "two.md": "# Part",
    });

    expect(built.linksTo("/w/two.md").map((edge) => edge.from)).toEqual([
      "/w/one.md",
      "/w/one.md",
      "/w/three.md",
    ]);
  });

  it("Notices a document that has since changed", () => {
    const built = workspace({ "one.md": "[x](two.md)", "two.md": "" });
    expect(built.linksTo("/w/two.md")).toHaveLength(1);

    built.setDocument("/w/one.md", "no links now", "markdown");

    expect(built.linksTo("/w/two.md")).toEqual([]);
  });
});

describe("Moving a file", () => {
  it("Rewrites links into it, each in its own manner", () => {
    const moved = after(
      {
        "one.md": "[a](two.md) [b](./two.md#part) [c](/two.md) [d](two) [[two]] [[two|shown]]",
        "two.md": "# Part",
      },
      [{ from: "/w/two.md", to: "/w/sub/renamed.md" }],
    );

    expect(moved["one.md"]).toBe(
      "[a](sub/renamed.md) [b](./sub/renamed.md#part) [c](/sub/renamed.md) [d](sub/renamed) [[renamed]] [[renamed|shown]]",
    );
  });

  it("Rewrites the links out of it that would otherwise break", () => {
    const moved = after(
      { "one.md": "[a](two.md) ![b](img/cat.png) [c](#here) [d](https://example.com)", "two.md": "", "img/cat.png": "" },
      [{ from: "/w/one.md", to: "/w/deep/er/one.md" }],
    );

    expect(moved["one.md"]).toBe(
      "[a](../../two.md) ![b](../../img/cat.png) [c](#here) [d](https://example.com)",
    );
  });

  it("Leaves a link alone when both ends move together", () => {
    const moved = after({ "notes/one.md": "[a](two.md)", "notes/two.md": "" }, [
      { from: "/w/notes", to: "/w/archive/notes" },
    ]);

    expect(moved["notes/one.md"]).toBe("[a](two.md)");
  });

  it("Rewrites links into a moved folder from outside it", () => {
    const moved = after({ "index.md": "[a](notes/two.md)", "notes/two.md": "" }, [
      { from: "/w/notes", to: "/w/archive/notes" },
    ]);

    expect(moved["index.md"]).toBe("[a](archive/notes/two.md)");
  });

  it("Rewrites a reference definition, which every use of the label shares", () => {
    const moved = after({ "one.md": "See [two].\n\n[two]: two.md 'Title'\n", "two.md": "" }, [
      { from: "/w/two.md", to: "/w/three.md" },
    ]);

    expect(moved["one.md"]).toBe("See [two].\n\n[two]: three.md 'Title'\n");
  });

  it("Rewrites the path of a moved asset", () => {
    const moved = after({ "one.md": '![x](cat.png)\n\n<img src="./cat.png">\n', "cat.png": "" }, [
      { from: "/w/cat.png", to: "/w/img/cat.png" },
    ]);

    expect(moved["one.md"]).toBe('![x](img/cat.png)\n\n<img src="./img/cat.png">\n');
  });

  it("Keeps an import pointing at a moved component", () => {
    const moved = after({ "docs/one.mdx": 'import Card from "../ui/card";\n\n<Card />\n', "ui/card.tsx": "" }, [
      { from: "/w/ui/card.tsx", to: "/w/docs/card.tsx" },
    ]);

    expect(moved["docs/one.mdx"]).toBe('import Card from "./card";\n\n<Card />\n');
  });

  it("Escapes a space the new path brings", () => {
    const moved = after({ "one.md": "[a](two.md) [b](<two.md>)", "two.md": "" }, [
      { from: "/w/two.md", to: "/w/my notes/two.md" },
    ]);

    expect(moved["one.md"]).toBe("[a](my%20notes/two.md) [b](<my notes/two.md>)");
  });

  it("Keeps naming the folder while the file is still its index", () => {
    const moved = after({ "one.md": "[a](guide/)", "guide/index.md": "" }, [
      { from: "/w/guide", to: "/w/manual" },
    ]);

    expect(moved["one.md"]).toBe("[a](manual/)");
  });

  it("Writes the new route when the site serves the file at one", () => {
    const files = { "one.md": "[a](/docs/two)", "content/docs/two.mdx": "" };
    const built = workspace(files);
    built.routes = {
      toFile: (route) => (route === "/docs/two" ? "/w/content/docs/two.mdx" : undefined),
      toRoute: (file) => (file === "/w/content/docs/guide/two.mdx" ? "/docs/guide/two" : undefined),
    };

    const edits = renameEdits(built, [
      { from: "/w/content/docs/two.mdx", to: "/w/content/docs/guide/two.mdx" },
    ]);

    expect(apply_text_edits(files["one.md"], edits.get("/w/one.md") ?? [])).toBe("[a](/docs/guide/two)");
  });
});
