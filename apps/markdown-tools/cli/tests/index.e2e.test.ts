import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 10_000 });

/** MDX page, the component it imports and the HTML both must render to. */
const FIXTURES = path.join(import.meta.dirname, "fixtures/render");

/**
 * The Rust CLI, which turbo builds first because this package depends on
 * `@ryangreenup/markdown-tools-rs`.
 */
const RUST_CLI = path.join(
  import.meta.dirname,
  "../../../markdown-tools-rs/target/release/markdown-tools",
);

describe("rendering MDX through the Rust CLI and this CLI", () => {
  it.each([
    { flags: [], name: "JSX compiled by this CLI" },
    { flags: ["--compiled"], name: "JSX compiled by the Rust CLI" },
  ])("renders the fixture to the expected HTML with $name", ({ flags }) => {
    const javascript = spawnSync(
      RUST_CLI,
      ["render", "javascript", ...flags, path.join(FIXTURES, "page.mdx")],
      { encoding: "utf8" },
    );

    expect({
      status: javascript.status,
      stderr: javascript.stderr,
    }).toStrictEqual({ status: 0, stderr: "" });

    const html = spawnSync(
      process.execPath,
      ["./dist/index.mjs", "render", "--base-dir", FIXTURES],
      { encoding: "utf8", input: javascript.stdout },
    );

    expect({ status: html.status, stderr: html.stderr }).toStrictEqual({
      status: 0,
      stderr: "",
    });
    expect(html.stdout).toBe(
      readFileSync(path.join(FIXTURES, "expected.html"), "utf8"),
    );
  });
});

describe("cli", () => {
  it("prints the provided message", () => {
    const { stdout } = spawnSync(
      process.execPath,
      ["./dist/index.mjs", "list", "--message", "hello world"],
      { encoding: "utf8" },
    );

    expect(stdout.trim()).toBe("hello world");
  });

  it("renders JavaScript from stdin to HTML", () => {
    const { stdout, stderr, status } = spawnSync(
      process.execPath,
      ["./dist/index.mjs", "render"],
      {
        encoding: "utf8",
        input: 'export default () => <p class="note">hi</p>;',
      },
    );

    expect({ status, stderr }).toStrictEqual({ status: 0, stderr: "" });
    expect(stdout.trim()).toBe('<p class="note">hi</p>');
  });

  it("wraps the HTML in a document when asked for a standalone one", () => {
    const { stdout, stderr, status } = spawnSync(
      process.execPath,
      ["./dist/index.mjs", "render", "--standalone"],
      { encoding: "utf8", input: "export default () => <p>hi</p>;" },
    );

    expect({ status, stderr }).toStrictEqual({ status: 0, stderr: "" });
    expect(stdout).toBe(
      '<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n</head>\n<body>\n<p>hi</p>\n</body>\n</html>\n',
    );
  });

  it("puts the Tailwind CSS for the used classes in the document head", () => {
    const { stdout, stderr, status } = spawnSync(
      process.execPath,
      ["./dist/index.mjs", "render", "--tailwind"],
      {
        encoding: "utf8",
        input: 'export default () => <p class="font-bold">hi</p>;',
      },
    );

    expect({ status, stderr }).toStrictEqual({ status: 0, stderr: "" });
    expect(stdout).toMatch(
      /^<!DOCTYPE html>[^]*<style>[^]*\.font-bold[^]*<\/style>\n<\/head>/u,
    );
    expect(stdout).not.toContain(".underline");
    expect(stdout).toContain('<body>\n<p class="font-bold">hi</p>\n</body>');
  });

  it.each(["bash", "zsh", "fish", "powershell"])(
    "generates a %s completion script",
    (shell) => {
      const { stdout, stderr, status } = spawnSync(
        process.execPath,
        ["./dist/index.mjs", "complete", shell],
        { encoding: "utf8" },
      );

      expect({ status, stderr }).toStrictEqual({ status: 0, stderr: "" });
      expect(stdout).toContain("markdown-tools-cli");
    },
  );

  it("includes list options in the completion definition", () => {
    const { stdout, stderr, status } = spawnSync(
      process.execPath,
      ["./dist/index.mjs", "complete", "fig"],
      { encoding: "utf8" },
    );

    expect({ status, stderr }).toStrictEqual({ status: 0, stderr: "" });
    expect(stdout).toContain('"name": "markdown-tools-cli list"');
    expect(stdout).toContain('"name": "--message"');
  });
});
