# @ryangreenup/color-scheme

## Overview

Color mode switcher (light, dark and system color scheme) for Solid 2.0 web and
Electron apps.

The choice is saved in `localStorage` and shown on `<html>` as the `.dark`
class, the `color-scheme` style and the `data-color-scheme` attribute.

`apps/storybook/web` is the example consumer.

## Entries

Each entry only loads what its runtime can run. Subpaths are relative to
`@ryangreenup/color-scheme`.

| Subpath              | Runs in       | Exports                                                                     |
| -------------------- | ------------- | --------------------------------------------------------------------------- |
| `.`                  | page          | `colorScheme`, `applyColorScheme`, `isColorSchemeChoice`, the script values |
| `./solid`            | page          | `ColorSchemeProvider`, `useColorScheme`                                     |
| `./script`           | page and Node | `colorSchemeScript`, `colorSchemeStorageKey`                                |
| `./vite`             | Node          | `colorSchemeScriptPlugin`, `colorSchemeScriptCspSource`                     |
| `./electron/main`    | Electron main | `syncNativeColorScheme`                                                     |
| `./electron/preload` | preload       | `colorSchemeBridge`, `ColorSchemeBridge`                                    |

## Usage

1. Wrap the app in the provider:

   ```tsx
   import { ColorSchemeProvider } from "@ryangreenup/color-scheme/solid";

   <ColorSchemeProvider>
     <App />
   </ColorSchemeProvider>;
   ```

2. Read and change the choice from any component:

   ```tsx
   import { colorScheme } from "@ryangreenup/color-scheme";
   import { useColorScheme } from "@ryangreenup/color-scheme/solid";

   const state = useColorScheme();
   // state().value is the choice; state().resolved is the scheme that shows.
   colorScheme.set("dark");
   ```

   The package has no menu or button. The app builds one from its own components
   (`apps/storybook/web/src/components/mode-toggle.tsx`).

3. Apply the saved choice before the first paint, so the page does not flash
   light. In a document component, put the script at the top of `<head>`:

   ```tsx
   import { colorSchemeScript } from "@ryangreenup/color-scheme/script";

   <script innerHTML={colorSchemeScript} />;
   ```

   For an `index.html` with a Content Security Policy `<meta>` tag, use the Vite
   plugin instead. It adds the script and allows it by hash:

   ```ts
   import { colorSchemeScriptPlugin } from "@ryangreenup/color-scheme/vite";

   plugins: [colorSchemeScriptPlugin()];
   ```

## Electron

1. In the main process, before the first window opens:

   ```ts
   import { syncNativeColorScheme } from "@ryangreenup/color-scheme/electron/main";

   const currentBackground = syncNativeColorScheme({
     light: "#ffffff",
     dark: "#0a0a0a",
   });
   new BrowserWindow({ backgroundColor: currentBackground() });
   ```

2. In the preload, add the bridge to the exposed object:

   ```ts
   import { colorSchemeBridge } from "@ryangreenup/color-scheme/electron/preload";

   contextBridge.exposeInMainWorld("desktop", { ...colorSchemeBridge });
   ```

3. In the page, send each change to the bridge:

   ```tsx
   <ColorSchemeProvider
     onChange={(state) => globalThis.desktop?.setColorScheme(state.value)}
   >
   ```

4. Bundle the package into the main process and the preload if the packaged app
   ships no `node_modules` (`build.externalizeDeps.exclude` in
   `electron.vite.config.ts`).

## Development

```sh
pnpm run build
pnpm run check-types
pnpm run lint
pnpm test
```

Consumers import the built `dist/`, so run `pnpm run build` (or `pnpm run dev`
to watch) after a change. Turbo does this for its own tasks.
