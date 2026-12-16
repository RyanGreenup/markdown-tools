import { describe, expect, it, vi } from "vitest";

import type { ZoomInput, ZoomLevel } from "../src/zoom";

import {
  maxZoomLevel,
  minZoomLevel,
  nextZoomLevel,
  zoomActionFor,
  zoomHandlers,
} from "../src/zoom";

vi.setConfig({ testTimeout: 5000 });

const key = (overrides: Partial<ZoomInput>): ZoomInput => ({
  type: "keyDown",
  key: "",
  code: "",
  control: false,
  meta: false,
  alt: false,
  ...overrides,
});

describe("zoomActionFor", () => {
  it.each([
    ["Ctrl+=", key({ control: true, key: "=", code: "Equal" }), "in"],
    ["Ctrl+Shift+=", key({ control: true, key: "+", code: "Equal" }), "in"],
    ["Cmd+-", key({ meta: true, key: "-", code: "Minus" }), "out"],
    ["Ctrl+0", key({ control: true, key: "0", code: "Digit0" }), "reset"],
    ["Ctrl+Numpad+", key({ control: true, key: "+", code: "NumpadAdd" }), "in"],
    [
      "Ctrl+Numpad-",
      key({ control: true, key: "-", code: "NumpadSubtract" }),
      "out",
    ],
    [
      "Ctrl+Numpad0",
      key({ control: true, key: "0", code: "Numpad0" }),
      "reset",
    ],
    ["= alone", key({ key: "=", code: "Equal" }), undefined],
    ["Ctrl+Alt+=", key({ control: true, alt: true, key: "=" }), undefined],
    [
      "Ctrl+= release",
      key({ type: "keyUp", control: true, key: "=" }),
      undefined,
    ],
    ["Ctrl+A", key({ control: true, key: "a", code: "KeyA" }), undefined],
  ])("maps %s", (_name, input, expected) => {
    expect(zoomActionFor(input)).toBe(expected);
  });
});

describe("nextZoomLevel", () => {
  it("steps and resets", () => {
    expect(nextZoomLevel(0, "in")).toBe(0.5);
    expect(nextZoomLevel(0, "out")).toBe(-0.5);
    expect(nextZoomLevel(2, "reset")).toBe(0);
  });

  it("stays within the limits", () => {
    expect(nextZoomLevel(maxZoomLevel, "in")).toBe(maxZoomLevel);
    expect(nextZoomLevel(minZoomLevel, "out")).toBe(minZoomLevel);
  });
});

/** A page that records its zoom level. */
const fakePage = (): ZoomLevel & { level: number } => {
  const page = {
    level: 0,
    getZoomLevel: (): number => page.level,
    setZoomLevel: (level: number): void => {
      page.level = level;
    },
  };
  return page;
};

describe("zoomHandlers", () => {
  it("zooms on shortcuts and swallows them", () => {
    const page = fakePage();
    const preventDefault = vi.fn<() => void>();

    zoomHandlers(page).onInput(
      { preventDefault },
      key({ control: true, key: "=" }),
    );

    expect(page.level).toBe(0.5);
    expect(preventDefault).toHaveBeenCalledOnce();
  });

  it("leaves other keys alone", () => {
    const page = fakePage();
    const preventDefault = vi.fn<() => void>();

    zoomHandlers(page).onInput(
      { preventDefault },
      key({ control: true, key: "c" }),
    );

    expect(page.level).toBe(0);
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it("zooms on Ctrl+wheel", () => {
    const page = fakePage();

    zoomHandlers(page).onWheel({}, "out");

    expect(page.level).toBe(-0.5);
  });
});
