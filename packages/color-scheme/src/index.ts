import type { ColorScheme, ColorSchemeState } from "@ui-sdk/core";

import { createColorScheme, createLocalStorage } from "@ui-sdk/core";

import { colorSchemeStorageKey } from "./script.js";

export type { ColorSchemeBridge, ColorSchemeChoice } from "./choice.js";
export { colorSchemeChoices, isColorSchemeChoice } from "./choice.js";
export { colorSchemeScript, colorSchemeStorageKey } from "./script.js";
export type { ColorSchemeState } from "@ui-sdk/core";

/**
 * Color scheme of the application
 *
 * One of `"light"`, `"dark"` or `"system"`, which follows `prefers-color-scheme`.
 *
 * The choice is saved in localStorage, and `ColorSchemeProvider` (in the
 * `solid` entry) writes it on `<html>` as `data-color-scheme`.
 */
export const colorScheme: ColorScheme = createColorScheme({
  storage: createLocalStorage(colorSchemeStorageKey),
  global: true,
});

/**
 * Shows `state` on `<html>`
 *
 * `.dark` selects the dark tokens and Tailwind's `dark:` variant, and
 * `color-scheme` styles native controls and scrollbars. Defaults to light if a
 * browser doesn't indicate either way.
 */
export function applyColorScheme(state: Readonly<ColorSchemeState>): void {
  const root = document.documentElement;
  const dark = state.resolved === "dark";
  root.classList.toggle("dark", dark);
  root.style.colorScheme = dark ? "dark" : "light";
}
