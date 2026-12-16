/**
 * Inline script to set the color before first paint
 *
 * No imports in here: build configs load this file in Node to hash the script
 * for a Content Security Policy (CSP), see `./vite.ts`.
 */

/** The localStorage key that keeps the chosen color scheme. */
export const colorSchemeStorageKey = "color-scheme";

/**
 * An inline script for the top of `<head>`
 *
 * It applies the saved color scheme before the first paint, which prevents a
 * flash of light colors before the JavaScript loads.
 *
 * It mirrors `applyColorScheme` in `./index.ts`: `.dark` on `<html>` selects
 * the dark tokens, `color-scheme` styles native controls, and
 * `data-color-scheme` contains the choice itself.
 */
export const colorSchemeScript: string = `(function () {
  var root = document.documentElement;
  var value = null;
  try {
    value = localStorage.getItem(${JSON.stringify(colorSchemeStorageKey)});
  } catch (error) {}
  if (value !== "light" && value !== "dark") value = "system";
  var dark =
    value === "dark" ||
    (value === "system" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  root.classList.toggle("dark", dark);
  root.style.colorScheme = dark ? "dark" : "light";
  root.setAttribute("data-color-scheme", value);
})();`;
