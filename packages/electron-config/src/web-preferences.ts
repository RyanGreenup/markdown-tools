import type { WebPreferences } from "electron";

/**
 * Web preferences for an isolated renderer
 *
 * The renderer is not permitted Node access and talks to the preload only through `contextBridge`.
 */
export function secureWebPreferences(preload: string): WebPreferences {
  return {
    preload,
    contextIsolation: true,
    nodeIntegration: false,
    // An ESM preload requires an unsandboxed preload process.
    sandbox: false,
  };
}
