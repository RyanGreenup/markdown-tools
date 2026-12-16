# Add an Electron build to a Solid 2 project

This guide adds a desktop build to an existing Solid 2 application. It keeps the
web build and adds an Electron main process, a preload script, and a client-only
renderer. Examples use pnpm, TypeScript, an ESM package (`"type": "module"`),
and the Solid 2 Vite plugin. Adapt the app entry, router, icons, and package
metadata to your project.

The worked example in this repository is `apps/storybook/web` (Solid 2, TanStack
Router, Tailwind CSS v4 and Solid UI). It uses Electron 45, electron-vite 6,
electron-builder 26, Vite 8, and `@solidjs/vite-plugin` 3. Use versions
compatible with your project's Node.js and Vite versions, and check each
package's requirements before upgrading.

Run every command below from the app directory.

## 1. Install build dependencies

```sh
pnpm add -D electron electron-vite electron-builder
```

In this workspace, `catalogMode: strict` makes pnpm write the packages as
`catalog:` and add their versions to the root `pnpm-workspace.yaml`.

pnpm blocks dependency build scripts it has not been told about, and fails the
install when it finds one. electron-builder pulls in `electron-winstaller`,
which only builds Windows (Squirrel) installers. Allow or deny each blocked
package under `allowBuilds` in `pnpm-workspace.yaml`:

```yaml
allowBuilds:
  # Only builds Windows installers; not needed for Linux targets.
  electron-winstaller: false
```

Keep `solid-js`, `@solidjs/web`, and `@solidjs/vite-plugin` as your app already
has them. `@electron-toolkit/utils` and `@electron-toolkit/preload` are
optional; this guide does not use them.

In `package.json`, keep the existing web scripts and add:

```json
{
  "type": "module",
  "main": "./out/main/index.js",
  "scripts": {
    "postinstall": "install-electron",
    "electron:dev": "electron-vite dev",
    "electron:build": "electron-vite build",
    "electron:start": "electron-vite preview",
    "electron:package": "electron-vite build && electron-builder --dir",
    "electron:dist": "electron-vite build && electron-builder"
  }
}
```

Merge these fields into the existing file; do not replace its other dependencies
or scripts. If a `postinstall` script already exists, combine the commands.
`install-electron` downloads Electron's binary. If you add the script after
installing, run `pnpm run postinstall` once (or reinstall). Commit the updated
lockfile.

Add `out/` and `release/` to `.gitignore`. Also exclude them from the formatter
and linter if those tools scan the app directory (for oxfmt, add them to
`.prettierignore`).

### Type-check the desktop sources

Install Node types if the project does not already have them:

```sh
pnpm add -D @types/node
```

Make the TypeScript configuration include `electron/` and
`electron.vite.config.ts`. For a single-config project, extend its existing
settings:

```json
{
  "compilerOptions": {
    "jsxImportSource": "@solidjs/web",
    "types": ["vite/client", "node"]
  },
  "include": ["src", "electron", "*.config.ts"]
}
```

Merge these fields into `tsconfig.json` and keep its other compiler options. If
the project separates Node and renderer configurations, put the main and preload
files in the Node configuration, and the renderer and any bridge declarations in
the renderer configuration. `electron-vite build` does not type-check; keep
running `tsgo --noEmit` (or `tsc --noEmit`) for every configuration.

## 2. Create the desktop renderer

A Solid start-mode web build may generate its entry and document shell (for
example, around `src/App.tsx` and `src/Document.tsx`). Electron instead needs a
standalone client entry that renders the app without a server.

Create `electron/renderer/index.html`:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:"
    />
    <link rel="icon" href="/favicon.ico" />
    <title>My App</title>
  </head>
  <body>
    <script type="module" src="./main.tsx"></script>
  </body>
</html>
```

Create `electron/renderer/main.tsx`, adjusting the import to the app's root
component:

```tsx
import { render } from "@solidjs/web";

import App from "../../src/App";

render(() => <App />, document.body);
```

Carry over the styles, providers, fonts, and document metadata that the web
entry or generated document normally supplies. Adapt the content security policy
to the resources you need; do not enable remote scripts or Node integration just
to make a dependency work.

## 3. Configure electron-vite

The renderer does not inherit `vite.config.ts`. Repeat every web plugin and
alias it needs. Create `electron.vite.config.ts`:

```ts
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { defineConfig } from "electron-vite";
import { resolve } from "node:path";

export default defineConfig({
  main: {
    build: { lib: { entry: resolve("electron/main/index.ts") } },
  },
  preload: {
    build: { lib: { entry: resolve("electron/preload/index.ts") } },
  },
  renderer: {
    root: resolve("electron/renderer"),
    publicDir: resolve("public"),
    // Only if the app imports through tsconfig paths (for example `~/`).
    resolve: { tsconfigPaths: true },
    plugins: [
      // Only for TanStack Router file routes. Must run before solid(), and
      // needs absolute paths because the renderer root is electron/renderer.
      tanstackRouter({
        target: "solid",
        autoCodeSplitting: true,
        routesDirectory: resolve("src/routes"),
        generatedRouteTree: resolve("src/routeTree.gen.ts"),
      }),
      // Plain client build: no start mode, main.tsx is the entry.
      solid(),
      // Only if the app uses Tailwind CSS.
      tailwindcss(),
    ],
    build: {
      target: "esnext",
      assetsInlineLimit: 0,
      rolldownOptions: { input: resolve("electron/renderer/index.html") },
    },
  },
});
```

This uses Vite 8's `rolldownOptions`. On a Vite version without it, use that
version's build input option. Add `electron/env.d.ts` with
`/// <reference types="electron-vite/node" />` if you use electron-vite's asset
imports.

### Tailwind CSS v4: name the source directory

Tailwind v4 finds class names by scanning from the Vite root. In the renderer
build the root is `electron/renderer`, so Tailwind never scans `src/`. The build
succeeds, but every utility class (and every Solid UI component style) is
missing. Add an explicit source to the stylesheet that imports Tailwind, for
example `src/App.css`:

```css
@import "tailwindcss";

/* Tailwind scans for classes from the Vite root, which is electron/renderer in
   the Electron build. Name src/ explicitly so both builds see it. */
@source ".";
```

The path is relative to the stylesheet. The web build is unaffected, because it
already scanned `src/`. To check, compare the CSS asset sizes of
`out/renderer/assets/` and the web build; a renderer stylesheet much smaller
than the web one means classes are missing.

## 4. Create the main process and preload

Create `electron/preload/index.ts`. Expose only narrow, typed values and
methods, and declare each one on `Window`:

```ts
import { contextBridge } from "electron";

interface DesktopBridge {
  readonly platform: NodeJS.Platform;
}

declare global {
  interface Window {
    /** Present only in the Electron build; undefined on the web. */
    readonly desktop?: DesktopBridge;
  }
}

const desktop: DesktopBridge = { platform: process.platform };
contextBridge.exposeInMainWorld("desktop", desktop);
```

If the app needs no bridge yet, the preload can be empty (`export {};`).

Create `electron/main/index.ts`:

```ts
import { BrowserWindow, app, shell } from "electron";
import { join } from "node:path";

// Replace with the HTTPS origins your app actually opens.
const externalOrigins = new Set(["https://v2.solidjs.com"]);

async function openExternal(url: string): Promise<void> {
  // URL.parse returns null for malformed URLs, which are rejected.
  const target = URL.parse(url);
  if (target?.protocol !== "https:" || !externalOrigins.has(target.origin)) {
    return;
  }
  try {
    await shell.openExternal(target.href);
  } catch (error) {
    console.error(error);
  }
}

async function createWindow(): Promise<void> {
  const window = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/index.mjs"),
      contextIsolation: true,
      nodeIntegration: false,
      // This ESM preload requires an unsandboxed preload process.
      sandbox: false,
    },
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    void openExternal(url);
    return { action: "deny" };
  });

  // Deny document navigation. Router navigation stays inside the page.
  window.webContents.on("will-navigate", (event) => {
    event.preventDefault();
  });

  try {
    // Set by `electron-vite dev`.
    const devUrl = process.env["ELECTRON_RENDERER_URL"];
    await (!app.isPackaged && devUrl !== undefined && devUrl !== ""
      ? window.loadURL(devUrl)
      : window.loadFile(join(import.meta.dirname, "../renderer/index.html")));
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
```

The paths match electron-vite's ESM output: `out/main/index.js`,
`out/preload/index.mjs`, and `out/renderer/index.html`. If you change the module
format or build settings, keep `package.json`'s `main` and the preload path in
step with the real output.

The sandbox is disabled because the preload is ESM. This reduces isolation: keep
context isolation on, Node integration off, the preload API minimal, and the
renderer content trusted. Prefer a sandbox-compatible preload if your setup
supports it. Restrict navigation and validate external URLs before opening them;
never give remote content access to privileged bridges.

### Lint rules for the Electron sources

Shared lint configs written for browser and test code may reject normal Electron
code. In this repository, `apps/storybook/web/oxlint.config.ts` adds these
overrides, scoped as narrowly as possible:

| Files              | Rule                                       | Reason                                                                                                    |
| ------------------ | ------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `electron/**`      | `vitest/require-hook`: off                 | Entry files run setup at the top level; they are not tests.                                               |
| `electron/main/**` | `eslint/no-console`: off                   | The main process logs to the terminal.                                                                    |
| `electron/main/**` | `node/no-process-env`: off                 | It reads `ELECTRON_RENDERER_URL`.                                                                         |
| `electron/main/**` | `eslint/no-void`: `allowAsStatement: true` | Event handlers return void, so async work starts as `void task();`, which `no-floating-promises` accepts. |

The same config's `unicorn/no-empty-file` and `import/unambiguous` rules reject
an empty preload, which is one reason the example preload exposes a small
bridge.

## 5. Adapt routing and server-only code

A packaged renderer loads from `file://`, where ordinary pathname routes are
read as file paths. With TanStack Router, use hash history only for packaged
files, so the web build keeps normal URLs:

```ts
import { createHashHistory, createRouter } from "@tanstack/solid-router";

const router = createRouter({
  routeTree,
  ...(globalThis.location?.protocol === "file:"
    ? { history: createHashHistory() }
    : {}),
});
```

Keep the rest of your router options. Other routers need their own hash-history
equivalent. To open a particular route in production, pass
`{ hash: "/your-route" }` to `loadFile`, and use the matching dev-server URL in
development.

Server functions and Node-only modules cannot run in the renderer. Move
privileged work to the main process and expose specific methods through
`contextBridge` and `ipcRenderer`; register the matching `ipcMain` handlers
before creating the window. Validate IPC arguments and the sender, scope
resources to the window that owns them, and clean up listeners and resources
when the window closes. Do not expose raw `ipcRenderer` or an unrestricted shell
to untrusted content. Where the web build calls a server-only module, have the
Electron renderer resolve a stub or an IPC-backed implementation instead, and
keep the browser and desktop behavior equivalent.

## 6. Configure packaging

Create `electron-builder.yml` and replace the identity with your own:

```yaml
appId: com.example.myapp
productName: My App
directories:
  output: release
files:
  - out/**
  - package.json
  # electron-vite bundles the renderer's dependencies into out/. Keep this
  # line only while main and preload import nothing but electron and Node
  # built-ins.
  - "!node_modules/**"
linux:
  # Without this, a scoped package name such as @scope/app becomes the
  # executable name "@scopeapp".
  executableName: myapp
  target:
    - AppImage
  category: Development
```

Two parts of this config are easy to miss:

- **`node_modules`.** Even with `files` limited to `out/**`, electron-builder
  copies every package in `dependencies` into the app archive. The renderer does
  not need them, because Vite has bundled them. In `apps/storybook/web` the
  archive drops from 22 MB to under 1 MB once they are excluded. If the main
  process or preload imports a runtime package (for example a native module),
  remove the exclusion, or exclude everything except that package.
- **`executableName`.** electron-builder names the Linux binary after the
  package name, with the scope's `@` and `/` mangled.

Add runtime assets and platform icons to the packaged files, and configure
Windows and macOS targets as needed.

### Native modules

Package the right binaries for each target OS and architecture. A module such as
`node-pty` must be unpacked from the ASAR archive (`asarUnpack`) because its
binding and helper cannot run inside it, and pnpm must be allowed to run its
build script (`allowBuilds`). If a native dependency needs an Electron-specific
build, run `pnpm exec electron-builder install-app-deps` after installing, or
append it to `postinstall`. Check the module's Electron, OS, and architecture
support first, and test the packaged app on each target; whether a rebuild is
needed depends on the module.

Code signing and macOS notarization are separate release tasks. Build and test
each target on a suitable host with the platform tools it needs; for example,
build a DMG on macOS.

## 7. Run and verify

```sh
pnpm install
pnpm electron:dev       # development window and HMR
pnpm electron:build     # compile to out/
pnpm electron:start     # run the compiled build
pnpm electron:package   # unpacked application under release/
pnpm electron:dist      # configured distributables under release/
```

For explicit platform targets, add scripts when needed:

```json
{
  "electron:dist:win": "electron-vite build && electron-builder --win",
  "electron:dist:mac": "electron-vite build && electron-builder --mac",
  "electron:dist:linux": "electron-vite build && electron-builder --linux"
}
```

These flags select a target. They do not guarantee cross-compilation or remove
platform-specific signing and tooling requirements.

Check each of these in the compiled build (`electron:start`) and in the unpacked
app (`release/linux-unpacked/<executableName>` on Linux):

- The app's styles load (see the Tailwind note in step 3).
- Navigation to a non-root route, and a reload while on it.
- Window close and reopen.
- Every bridge and IPC-backed feature (for the example,
  `window.desktop.platform`).
- No errors in the renderer console.

Playwright can drive these checks with `_electron.launch()`, passing the app
directory as an argument for the compiled build, or the packaged executable as
`executablePath`. Also test the real installer or image; a successful Vite build
does not prove that native binaries, packaging, or signing work. Finally, run
the web build and check its routes, to make sure the desktop target did not
break it.

For VS Code debugging, run `electron-vite --sourcemap` for the main process and
attach a Chrome debugger to the renderer, with `webRoot` set to
`${workspaceFolder}/electron/renderer`. Do not expose the debugging port to
untrusted networks.

## Reference files

In `apps/storybook/web`:

- `package.json`: `main` and the `electron:*` scripts.
- `electron.vite.config.ts`: the three build targets and the renderer plugins.
- `electron-builder.yml`: packaging.
- `electron/main/index.ts`, `electron/preload/index.ts`, `electron/renderer/`:
  the desktop sources.
- `src/App.tsx`: hash history under `file://`.
- `src/App.css`: the Tailwind `@source` line.
- `oxlint.config.ts`: the Electron lint overrides.

## Optional release and environment features

- **Auto-updates:** Choose an update provider and supported distribution
  formats, configure publishing, and integrate an updater such as
  `electron-updater` in the main process. Configure signing, versioning, update
  metadata, and a real endpoint, and test updates between installed releases.
  Skip this if distribution does not need it.
- **macOS privacy and entitlements:** Add `NSCameraUsageDescription`,
  `NSMicrophoneUsageDescription`, or file-access descriptions to `Info.plist`
  only for capabilities the app uses, with accurate explanations. Configure
  signing, hardened-runtime entitlements, and notarization for the actual
  capabilities and distribution method. Test permission prompts and packaged
  behavior on macOS.
- **Download mirrors and dependency layout:** Use an organization-approved
  Electron download mirror only when needed, and change pnpm's hoisting policy
  only for a demonstrated dependency compatibility issue.
- **Installer branding:** Supply your own platform icons, application ID,
  publisher information, installer names, and shortcuts. Verify packaged
  resources and installer behavior for each target.
