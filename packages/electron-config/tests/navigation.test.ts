import type { Shell } from "electron";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createExternalOpener } from "../src/navigation";

const openExternal = vi.hoisted(() => vi.fn<Shell["openExternal"]>());

// The whole `Shell`, so the mock matches the module's type.
const shell = vi.hoisted((): Shell => ({
  beep: vi.fn<Shell["beep"]>(),
  openExternal,
  openPath: vi.fn<Shell["openPath"]>(),
  readShortcutLink: vi.fn<Shell["readShortcutLink"]>(),
  showItemInFolder: vi.fn<Shell["showItemInFolder"]>(),
  trashItem: vi.fn<Shell["trashItem"]>(),
  // Overloaded; a no-argument signature fits both overloads.
  writeShortcutLink: vi.fn<() => boolean>(),
}));

vi.mock(import("electron"), () => ({ shell }));

vi.setConfig({ testTimeout: 5000 });

describe("createExternalOpener", () => {
  const open = createExternalOpener(["https://docs.solidjs.com"]);

  afterEach(() => {
    openExternal.mockClear();
  });

  it("opens an allowed HTTPS origin", async () => {
    await open("https://docs.solidjs.com/guides");

    expect(openExternal).toHaveBeenCalledWith(
      "https://docs.solidjs.com/guides",
    );
  });

  it.each([
    // oxlint-disable-next-line sonarjs/no-clear-text-protocols -- the case under test
    ["plain HTTP", "http://docs.solidjs.com/"],
    ["another origin", "https://example.com/"],
    ["a malformed URL", "not a url"],
  ])("ignores %s", async (_name, url) => {
    await open(url);

    expect(openExternal).not.toHaveBeenCalled();
  });
});
