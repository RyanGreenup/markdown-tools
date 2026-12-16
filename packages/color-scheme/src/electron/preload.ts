import { ipcRenderer } from "electron";

import type { ColorSchemeBridge } from "../choice.js";

import { colorSchemeChannel } from "../choice.js";

export type { ColorSchemeBridge } from "../choice.js";

/**
 * The color scheme part of a preload bridge
 *
 * Spread it into the object the preload exposes with
 * `contextBridge.exposeInMainWorld`. The page then calls `setColorScheme`, and
 * `syncNativeColorScheme` in the main process receives the choice.
 */
export const colorSchemeBridge: ColorSchemeBridge = {
  setColorScheme: (value) => {
    ipcRenderer.send(colorSchemeChannel, value);
  },
};
