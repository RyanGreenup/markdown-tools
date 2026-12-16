import type { Event, Input, WebContents } from "electron";

const zoomInKeys = new Set(["=", "+", "NumpadAdd"]);
const zoomOutKeys = new Set(["-", "NumpadSubtract"]);
const resetKeys = new Set(["0", "Numpad0"]);

/** How far one key press or wheel notch moves the zoom level. */
export const zoomStep = 0.5;

/** The smallest zoom level reachable from the keyboard or wheel. */
export const minZoomLevel = -3;

/** The largest zoom level reachable from the keyboard or wheel. */
export const maxZoomLevel = 5;

/** A zoom request: in, out, or back to the default level. */
export type ZoomAction = "in" | "out" | "reset";

/** The parts of a key event that decide a zoom shortcut. */
export type ZoomInput = Readonly<
  Pick<Input, "type" | "key" | "code" | "control" | "meta" | "alt">
>;

/** The zoom level of a page, read and written. */
export interface ZoomLevel {
  readonly getZoomLevel: () => number;
  readonly setZoomLevel: (level: number) => void;
}

/** Listeners for the `WebContents` events that request a zoom. */
export interface ZoomHandlers {
  /** For `before-input-event`: handles and swallows the zoom shortcuts. */
  readonly onInput: (
    event: Readonly<Pick<Event, "preventDefault">>,
    input: ZoomInput,
  ) => void;
  /** For `zoom-changed`, which Electron emits on Ctrl+wheel. */
  readonly onWheel: (event: unknown, direction: "in" | "out") => void;
}

/**
 * Zoom action for a key event
 *
 * Ctrl (or Cmd) with `=` or `+` zooms in, with `-` zooms out and with `0`
 * resets. `=` is accepted so the shortcut works without Shift. Returns
 * `undefined` for any other key, for key releases and when Alt is held.
 */
export function zoomActionFor(input: ZoomInput): ZoomAction | undefined {
  if (input.type !== "keyDown" || !(input.control || input.meta) || input.alt) {
    return undefined;
  }
  const matches = (keys: ReadonlySet<string>): boolean =>
    keys.has(input.key) || keys.has(input.code);
  if (matches(zoomInKeys)) {
    return "in";
  }
  if (matches(zoomOutKeys)) {
    return "out";
  }
  if (matches(resetKeys)) {
    return "reset";
  }
  return undefined;
}

/** The zoom level after `action`, kept between the limits. */
export function nextZoomLevel(current: number, action: ZoomAction): number {
  if (action === "reset") {
    return 0;
  }
  const next = action === "in" ? current + zoomStep : current - zoomStep;
  return Math.min(maxZoomLevel, Math.max(minZoomLevel, next));
}

/** Creates the zoom listeners for a page. `enableZoom` registers them. */
export function zoomHandlers(page: ZoomLevel): ZoomHandlers {
  const apply = (action: ZoomAction): void => {
    page.setZoomLevel(nextZoomLevel(page.getZoomLevel(), action));
  };
  return {
    onInput: (event, input) => {
      const action = zoomActionFor(input);
      if (action !== undefined) {
        event.preventDefault();
        apply(action);
      }
    },
    onWheel: (_event, direction) => {
      apply(direction);
    },
  };
}

/**
 * Enables zoom in and out
 *
 * Handles the keyboard shortcuts (see `zoomActionFor`) and Ctrl+wheel, which
 * Electron reports as `zoom-changed` but does not act on by itself.
 */
export function enableZoom(
  contents: Pick<WebContents, "on" | "getZoomLevel" | "setZoomLevel">,
): void {
  const handlers = zoomHandlers(contents);
  contents.on("before-input-event", handlers.onInput);
  contents.on("zoom-changed", handlers.onWheel);
}
