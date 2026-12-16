import { describe, expect, it, vi } from "vitest";

import { fillPattern, paramsOf } from "../src/route-pattern.js";

vi.setConfig({ testTimeout: 5000 });

describe("paramsOf", () => {
  it("lists required, optional, and wildcard params in path order", () => {
    expect(paramsOf("/a/:id/:tab?/*rest")).toStrictEqual([
      { name: "id", optional: false, wildcard: false },
      { name: "tab", optional: true, wildcard: false },
      { name: "rest", optional: false, wildcard: true },
    ]);
  });
});

describe("fillPattern", () => {
  it("encodes each value and keeps the slashes of a wildcard", () => {
    const query = new URLSearchParams({ id: "a b/c", rest: "x/y z" });

    expect(fillPattern("/users/:id/*rest", query)).toBe(
      "/users/a%20b%2Fc/x/y%20z",
    );
  });

  it("drops the segment of an absent optional param", () => {
    expect(fillPattern("/users/:id?", new URLSearchParams())).toBe("/users");
    expect(fillPattern("/:id?", new URLSearchParams())).toBe("/");
  });

  it("rejects a missing required param", () => {
    expect(() => fillPattern("/users/:id", new URLSearchParams())).toThrow(
      "Missing route params: id",
    );
  });

  it.each(["..", ".", "a//b"])("rejects the unsafe value %j", (rest) => {
    expect(() => fillPattern("/*rest", new URLSearchParams({ rest }))).toThrow(
      'Invalid value for "rest"',
    );
  });
});
