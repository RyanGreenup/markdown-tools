import type { JSX } from "@solidjs/web";
import type { Accessor } from "solid-js";

import { createComponent } from "@solidjs/web";
import { Preferences, usePreference } from "@ui-sdk/solid/preferences";
import { createEffect } from "solid-js";

import type { ColorSchemeState } from "./index.js";

import { applyColorScheme, colorScheme } from "./index.js";

/**
 * The current color scheme, as a signal
 *
 * `value` is the choice and `resolved` is the scheme that shows.
 *
 * Change the choice with `colorScheme.set`.
 */
export function useColorScheme(): Accessor<ColorSchemeState> {
  return usePreference(colorScheme);
}

/** Props of `ColorSchemeProvider`. */
export interface ColorSchemeProviderProps {
  readonly children: JSX.Element;
  /**
   * Callback triggered when the state changes
   *
   * Called with the state at the start and after every change, for a host
   * that shows the scheme outside the page, such as an Electron window.
   */
  readonly onChange?: (state: Readonly<ColorSchemeState>) => void;
}

/**
 * Applies the app's color scheme to the page and keeps it current.
 *
 * `Preferences` writes the choice on `<html>`; the effect adds `.dark` for the
 * scheme in use, which changes with the choice and, on `"system"`, with the
 * device's setting.
 *
 * Written without JSX so that the package build does not require the Solid compiler.
 */
export function ColorSchemeProvider(
  props: ColorSchemeProviderProps,
): JSX.Element {
  const state = useColorScheme();

  createEffect(
    () => state(),
    (current) => {
      applyColorScheme(current);
      props.onChange?.(current);
    },
  );

  return createComponent(Preferences, {
    preferences: [colorScheme],
    get children() {
      return props.children;
    },
  });
}
