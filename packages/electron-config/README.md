# `@ryangreenup/electron-config`

## Overview

Shared Electron main-process helpers, this allows each app to focus on its own
values (allowed origins, renderer loading). Color scheme sync is in
`@ryangreenup/color-scheme/electron/main`.

| Export                 | Purpose                                                                    |
| ---------------------- | -------------------------------------------------------------------------- |
| `enableZoom`           | Ctrl/Cmd `=` `+` `-` `0` and Ctrl+wheel zoom, limited to `-3`..`5` levels. |
| `secureWebPreferences` | Context isolation on, Node integration off, for a given preload path.      |
| `createExternalOpener` | Opens allowed HTTPS origins in the system browser.                         |
| `guardNavigation`      | Denies new windows (sends them to the opener) and document navigation.     |

## Usage

`electron-vite` leaves `dependencies` as runtime imports in the main bundle. If
the packaged app does not provide `node_modules`, list this package in
`build.externalizeDeps.exclude` for `main` so it is bundled.

```ts
import {
  createExternalOpener,
  enableZoom,
  guardNavigation,
  secureWebPreferences,
} from "@ryangreenup/electron-config";

const openExternal = createExternalOpener(["https://docs.solidjs.com"]);

const window = new BrowserWindow({
  webPreferences: secureWebPreferences(preloadPath),
});
guardNavigation(window.webContents, openExternal);
enableZoom(window.webContents);
```
