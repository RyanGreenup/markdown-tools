import { describe, expect, it, vi } from "vitest";

import { colorSchemeChoices, isColorSchemeChoice } from "../src/choice.js";
import { colorSchemeScript, colorSchemeStorageKey } from "../src/script.js";
import {
  colorSchemeScriptCspSource,
  colorSchemeScriptPlugin,
} from "../src/vite.js";

vi.setConfig({ testTimeout: 5000 });

/** Runs the plugin's `transformIndexHtml` hook on `html`. */
const transform = (html: string): unknown => {
  const hook = colorSchemeScriptPlugin().transformIndexHtml;
  if (typeof hook !== "function") {
    throw new TypeError("transformIndexHtml is not a function");
  }
  return Reflect.apply(hook, undefined, [html, undefined]);
};

describe("isColorSchemeChoice", () => {
  it("accepts every choice", () => {
    expect(
      colorSchemeChoices.every((choice) => isColorSchemeChoice(choice)),
    ).toBe(true);
  });

  it("rejects anything else", () => {
    expect(
      ["auto", "", undefined, 1].some((value) => isColorSchemeChoice(value)),
    ).toBe(false);
  });
});

describe("colorSchemeScript", () => {
  it("reads the saved choice by its storage key", () => {
    expect(colorSchemeScript).toContain(
      `localStorage.getItem("${colorSchemeStorageKey}")`,
    );
  });
});

describe("colorSchemeScriptPlugin", () => {
  it("allows the script by hash and adds it to the head", () => {
    const page = `<meta content="default-src 'self'; script-src 'self'; img-src 'self'" />`;

    expect(transform(page)).toStrictEqual({
      html: `<meta content="default-src 'self'; script-src 'self' ${colorSchemeScriptCspSource}; img-src 'self'" />`,
      tags: [{ tag: "script", children: colorSchemeScript, injectTo: "head" }],
    });
  });

  it("fails on a page with no script policy to extend", () => {
    expect(() => transform("<head></head>")).toThrow(`no "script-src 'self'"`);
  });
});
