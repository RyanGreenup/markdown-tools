import type { ColorSchemeBridge } from "@ryangreenup/color-scheme/electron/preload";

import { colorSchemeBridge } from "@ryangreenup/color-scheme/electron/preload";
import { contextBridge } from "electron";

/**
 * The API the preload exposes to the renderer as `window.desktop`
 *
 * Includes `setColorScheme`, which sets the window's native color scheme.
 */
interface DesktopBridge extends ColorSchemeBridge {
  /** The host operating system, such as "linux" or "darwin". */
  readonly platform: NodeJS.Platform;
}

declare global {
  /** Present only in the Electron build; undefined on the web. */
  var desktop: DesktopBridge | undefined;
}

// Keep this bridge narrow: expose specific values and methods, never raw
// ipcRenderer or Node modules.
const desktop: DesktopBridge = {
  platform: process.platform,
  ...colorSchemeBridge,
};
contextBridge.exposeInMainWorld("desktop", desktop);
