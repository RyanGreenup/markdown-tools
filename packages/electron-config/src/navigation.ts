import type { WebContents } from "electron";

import { shell } from "electron";

/** Opens a URL outside the app, if allowed. */
export type ExternalOpener = (url: string) => Promise<void>;

/**
 * Creates an opener for external links
 *
 * The opener sends `url` to the system browser only when it is HTTPS and its
 * origin is in `origins`. It ignores anything else, including malformed URLs,
 * and logs a failure to open.
 */
export function createExternalOpener(
  origins: Iterable<string>,
): ExternalOpener {
  const allowed = new Set(origins);
  return async (url) => {
    // URL.parse returns null for malformed URLs, which are rejected.
    const target = URL.parse(url);
    if (target?.protocol !== "https:" || !allowed.has(target.origin)) {
      return;
    }
    try {
      await shell.openExternal(target.href);
    } catch (error) {
      console.error(error);
    }
  };
}

/** The parts of `WebContents` required by the navigation guard */
export interface Navigable {
  readonly on: WebContents["on"];
  readonly setWindowOpenHandler: WebContents["setWindowOpenHandler"];
}

/**
 * Prevents URL opening in the Electron application as a webpage
 *
 * New windows (`target="_blank"`) are denied and their URL goes to `open`.
 * Document navigation is denied; router navigation stays inside the page.
 */
export function guardNavigation(
  contents: Navigable,
  open: ExternalOpener,
): void {
  contents.setWindowOpenHandler(({ url }) => {
    void open(url);
    return { action: "deny" };
  });
  contents.on("will-navigate", (event) => {
    event.preventDefault();
  });
}
