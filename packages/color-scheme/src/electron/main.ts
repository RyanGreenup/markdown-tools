import { BrowserWindow, ipcMain, nativeTheme } from "electron";

import { colorSchemeChannel, isColorSchemeChoice } from "../choice.js";

/**
 * Background color of a window in each scheme
 *
 * Set these to the page's background in each scheme, as hex.
 *
 * The window paints it before the page's CSS loads, so it does not flash white.
 *
 * In an ideal world this would be a common source of truth with the CSS, but don't
 * let perfect be the enemy of sleep hygiene.
 */
export interface WindowBackgrounds {
  readonly light: string;
  readonly dark: string;
}

/**
 * Synchronises the native side of the app on the page's color scheme
 *
 * Call it once, before the first window opens. It:
 *
 * - sets `nativeTheme.themeSource` to the choice the page sends through
 *   `colorSchemeBridge` (see the `electron/preload` entry). `"system"`, the
 *   default, follows the OS, which is what `prefers-color-scheme` in the page
 *   reports.
 * - repaints the background of every window when the scheme changes.
 *
 * Returns the background for the scheme in use. Pass it as `backgroundColor` to each new window.
 */
export function syncNativeColorScheme(
  backgrounds: WindowBackgrounds,
): () => string {
  const currentBackground = (): string =>
    nativeTheme.shouldUseDarkColors ? backgrounds.dark : backgrounds.light;

  ipcMain.on(colorSchemeChannel, (_event, value: unknown) => {
    if (isColorSchemeChoice(value) && nativeTheme.themeSource !== value) {
      nativeTheme.themeSource = value;
    }
  });

  // Fires when the OS setting or `themeSource` changes.
  nativeTheme.on("updated", () => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.setBackgroundColor(currentBackground());
    }
  });

  return currentBackground;
}
