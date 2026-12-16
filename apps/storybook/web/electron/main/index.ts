import { syncNativeColorScheme } from "@ryangreenup/color-scheme/electron/main";
import {
  createExternalOpener,
  enableZoom,
  guardNavigation,
  secureWebPreferences,
} from "@ryangreenup/electron-config";
import { BrowserWindow, app } from "electron";
import { join } from "node:path";

/**
 * The window background for the scheme in use
 *
 * Also keeps the native theme on the renderer's color scheme choice. The colors
 * are the `--background` token of each scheme in `src/solid-ui.css`, as hex;
 * the window paints one before the renderer's CSS loads, so it does not flash
 * white.
 */
const currentBackground = syncNativeColorScheme({
  light: "#ffffff",
  dark: "#0a0a0a",
});

/**
 * External origins
 *
 * External origins (HTTPS) that links in the app may trigger to open in the system
 * browser.
 */
const openExternal = createExternalOpener([
  "https://v2.solidjs.com",
  "https://docs.solidjs.com",
]);

/**
 * Loads the frontend renderer
 *
 * This will load the dev server in development mode and the built renderer
 * otherwise.
 */
async function loadRenderer(window: BrowserWindow): Promise<void> {
  // Set by `electron-vite dev`.
  const devUrl = process.env["ELECTRON_RENDERER_URL"];
  await (!app.isPackaged && devUrl !== undefined && devUrl !== ""
    ? window.loadURL(devUrl)
    : window.loadFile(join(import.meta.dirname, "../renderer/index.html")));
}

/** Creates the main window and loads the renderer. Logs any failure. */
async function createWindow(): Promise<void> {
  const window = new BrowserWindow({
    width: 1200,
    height: 800,
    backgroundColor: currentBackground(),
    webPreferences: secureWebPreferences(
      join(import.meta.dirname, "../preload/index.mjs"),
    ),
  });

  guardNavigation(window.webContents, openExternal);
  enableZoom(window.webContents);

  try {
    await loadRenderer(window);
  } catch (error) {
    console.error(error);
  }
}

// Registered as an event rather than awaiting app.whenReady() at the top
// level, which can deadlock an ESM main entry.
app.on("ready", () => {
  void createWindow();
});
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    void createWindow();
  }
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
