/**
 * Shared parts of the color scheme used by every runtime.
 *
 * There are No imports in here as the page, the Electron main process and the
 * preload all load this file.
 */

/**
 * A color scheme the user can choose
 *
 * `"system"` follows the device's setting. Electron's `nativeTheme.themeSource`
 * takes the same three values.
 */
export type ColorSchemeChoice = "system" | "light" | "dark";

/** Every choice, in the order a menu lists them. */
export const colorSchemeChoices: readonly ColorSchemeChoice[] = [
  "light",
  "dark",
  "system",
];

/** Whether `value` is a color scheme choice. */
export const isColorSchemeChoice = (
  value: unknown,
): value is ColorSchemeChoice =>
  value === "system" || value === "light" || value === "dark";

/** The IPC channel on which the page tells the Electron main process its choice. */
export const colorSchemeChannel = "color-scheme:set";

/** What the Electron preload exposes to the page for the color scheme. */
export interface ColorSchemeBridge {
  /**
   * Sets the window's native color scheme
   *
   * This colors menus, scrollbars, title bar, and the page's `prefers-color-scheme`.
   * `"system"` follows the OS setting.
   */
  readonly setColorScheme: (value: ColorSchemeChoice) => void;
}
