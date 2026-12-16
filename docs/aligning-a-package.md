## Aligning a package with the monorepo conventions

Use this guide when you bring a package into the workspace from a template, a
scaffolder (`pnpm create solid`, `npm create vite`), or another repository. The
goal is a package that installs through the root workspace, uses the shared
configs, and passes `pnpm run check`.

Reference packages to copy from:

| Package kind     | Reference                                |
| ---------------- | ---------------------------------------- |
| Node library     | `apps/markdown-tools/lib`                        |
| Node CLI         | `apps/markdown-tools/cli`                        |
| Solid + Vite app | `apps/storybook/web-app`            |
| Solid 2.0 app    | `apps/storybook/web`                     |
| App + Storybook  | `apps/storybook/web-app-with-storybook*` |

### 1. Put the package inside the workspace

1. Place the package where a glob in the root `pnpm-workspace.yaml` matches it
   (`apps/*/*`, `packages/*`). No glob change is needed for those paths.
2. Delete any workspace or lockfile that the template brought with it:
   `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`,
   `bun.lock`. A nested `pnpm-workspace.yaml` makes the package its own
   workspace root.
3. Move anything useful from the deleted `pnpm-workspace.yaml` (for example
   `minimumReleaseAgeExclude` entries) into the root `pnpm-workspace.yaml`.

### 2. Rewrite `package.json`

1. Name the package `@ryangreenup/<name>`. Prefix app packages with `markdown-tools-`
   (`@ryangreenup/markdown-tools-lib`, `@ryangreenup/markdown-tools-web`).
2. Copy the metadata from a reference package:

   ```json
   {
     "name": "@ryangreenup/markdown-tools-web",
     "version": "0.0.1",
     "private": true,
     "description": "One line about the package",
     "license": "MIT",
     "author": "Ryan Greenup <ryanxgreenup@gmail.com>",
     "type": "module"
   }
   ```

   Apps also copy `engines` and `packageManager` from
   `apps/storybook/web-app/package.json`.

3. Give it the standard scripts. `scripts/check-scripts.mjs` fails the check
   when `lint`, `format` or `fix` is missing, when `check-types` is missing and
   a `tsconfig.json` exists, or when `test` is missing and a `test`/`tests`
   directory exists.

   ```json
   {
     "check-types": "tsgo --skipLibCheck --noEmit",
     "format": "oxfmt -c node_modules/@ryangreenup/oxlint-config/oxfmt.json --write .",
     "lint": "oxlint --type-aware --type-check . && oxfmt -c node_modules/@ryangreenup/oxlint-config/oxfmt.json --check .",
     "fix": "oxlint --fix --fix-suggestions --type-aware --type-check .",
     "test": "vitest run"
   }
   ```

   Add the build scripts for the package kind: `tsdown` / `tsdown --watch` for
   libraries and CLIs, `vite build` / `vite` / `vite preview` for apps. `test`
   must run once and exit (`vitest run`, not `vitest`), because turbo runs it in
   `pnpm run check`.

4. Add the shared dev dependencies:

   ```json
   {
     "@ryangreenup/oxlint-config": "workspace:*",
     "@ryangreenup/typescript-config": "workspace:*",
     "@types/node": "catalog:",
     "@typescript/native-preview": "catalog:",
     "oxfmt": "catalog:",
     "oxlint": "catalog:",
     "oxlint-tsgolint": "catalog:",
     "typescript": "catalog:"
   }
   ```

5. Drop tools that the shared configs replace, such as `eslint`,
   `eslint-plugin-*`, `prettier` and a direct `typescript` version range.

### 3. Move every version into a catalog

`syncpack lint` (in `pnpm run check`) requires `workspace:*` for internal
packages and `catalog:` for everything else.

1. For each dependency, replace the version range with `catalog:`.
2. If the dependency is not in the `catalog:` block of the root
   `pnpm-workspace.yaml`, add it there, keeping the list sorted.
3. If the package needs a version that conflicts with the default catalog (for
   example Solid 2.0 while the rest of the repo uses Solid 1.9), add a named
   catalog under `catalogs:` and reference it as `catalog:<name>`. Existing
   examples: `tui`, `tui-lib`, `solid2`. Put every package that must move in
   lockstep in the same named catalog.
4. Prefer the default catalog's version when the package works with it. Only
   create a named catalog for a real incompatibility.

### 4. Install

1. Run `pnpm install` from the repository root.
2. If the template was installed earlier, the lockfile may keep stale versions
   for its importer. Run `pnpm dedupe` and check that the package links the same
   versions as its siblings:

   ```sh
   readlink apps/<group>/<name>/node_modules/oxlint
   readlink packages/oxlint-config/node_modules/oxlint
   ```

   Two different oxlint versions show up later as
   `OxlintConfig is not assignable to OxlintConfig` errors in
   `oxlint.config.ts`.

3. If you renamed or moved the package directory after installing, its
   `node_modules` can hold links to the old path. Delete that `node_modules` and
   run `pnpm install` again.

### 5. Replace `tsconfig.json`

Extend the preset for the runtime and set `include` in the package itself (paths
in the preset resolve relative to the config package):

```json
{
  "extends": "@ryangreenup/typescript-config/solid-vite-app.json",
  "include": ["src", "vite.config.ts"]
}
```

Presets: `node-app.json` (libraries, CLIs), `solid-vite-app.json` (Solid apps),
`node-app-cjs.json`, `nextjs.json`, `strapi.json`. See
`packages/typescript_config/README.md`.

Add `include` entries for every TypeScript file outside `src` (`tests`,
`vite.config.ts`, `vitest-setup.ts`, `.storybook`).

Override only what the package needs, with a comment that gives the reason:

- Apps emit no declarations. If inferred types cannot be isolated (Storybook
  `satisfies` meta objects, TanStack Router route modules, vanilla-extract
  recipes), turn off `isolatedDeclarations`, `declaration` and `declarationMap`.
- Solid 2.0 apps set `"jsxImportSource": "@solidjs/web"`.

### 6. Replace `oxlint.config.ts`

Extend one complete preset and add the integration presets the package uses:

```ts
import { solid, tanstackRouter, vite } from "@ryangreenup/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [solid, vite, tanstackRouter],
});
```

Complete presets: `base`, `cliCfg`, `solid`, `vanillaExtractSolid`, `react`.
Integration presets: `vite`, `tanstackRouter`, `playwright`, `electron`.

Then add overrides only for files whose shape a tool dictates, each with a
comment that names the tool:

- `ignorePatterns` for generated files (for example `src/routeTree.gen.ts`).
  Ignore patterns in extended presets are not applied, so repeat them here.
- Files that a framework loads by name and default export (Vite plugin entry
  files such as `src/App.tsx`, `.storybook/*`, `*.stories.ts`): turn off
  `import/no-default-export` and, if the name is fixed, `unicorn/filename-case`.
- Files imported only for their side effect (global CSS, `vitest-setup.ts`):
  turn off `import/no-unassigned-import`.

Do not turn off a rule because the template code breaks it. Fix the code instead
(step 9).

### 7. Formatting

1. Use the shared oxfmt config through the `format` and `lint` scripts. Do not
   add a local `.oxfmtrc`, `.prettierrc` or `.editorconfig`.
2. If a generated file must not be formatted, list it in a `.prettierignore` in
   the package (oxfmt reads it):

   ```text
   # Generated by @tanstack/router-plugin
   src/routeTree.gen.ts
   ```

3. Run `pnpm run format` in the package. If it rewrote a generated file, restore
   that file with `git checkout`, add the ignore, and run it again.

### 8. Align the remaining files

- `.gitignore`: copy it from a reference package (`node_modules`, `dist`,
  `coverage`, `*.log`, `*.tsbuildinfo`, `.env`, `.env*.local`). Drop entries for
  hosts and IDEs the repo does not use.
- `vite.config.ts`: type the config and export it with the disable comment that
  the siblings use:

  ```ts
  import type { UserConfig } from "vite";

  import { defineConfig } from "vite";

  const config: UserConfig = defineConfig({
    // ...
  });

  // Vite requires a default export for its config file
  // oxlint-disable-next-line import/no-default-export
  export default config;
  ```

- Libraries and CLIs: copy `tsdown.config.ts` and, for coverage,
  `vitest.config.ts` from `apps/markdown-tools/lib`.
- README: remove template instructions that no longer apply (for example
  "install with npm" or "this lockfile can be removed").

### 9. Fix the code until the checks pass

Run these in the package directory and fix each error:

```sh
pnpm run check-types
pnpm run lint
pnpm run test
pnpm run build
```

Errors that templates usually have:

| Error                                                         | Fix                                                                                     |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `unicorn/filename-case`                                       | Rename to kebab-case with `git mv` (`Counter.tsx` to `counter.tsx`) and update imports. |
| `import/no-default-export`                                    | Use a named export: `export const Counter: Component = () => ...`.                      |
| `explicit-function-return-type`, `jsdoc-public/require-jsdoc` | Add the return type (`JSX.Element`); a typed `const` component needs no JSDoc.          |
| `no-unsafe-type-assertion`                                    | Replace the `as` cast with a type guard.                                                |
| `require-await`, `promise-function-async`                     | Make the function synchronous, or make it `async` and actually `await`.                 |
| `no-use-before-define` on a TanStack `Route`                  | Use `getRouteApi("/path")` in the component instead of `Route`.                         |
| `vitest/consistent-test-it`, `require-test-timeout`           | Use `it(name, { timeout: 5000 }, fn)` inside `describe`.                                |
| `vitest/padding-around-*`                                     | Add a blank line before each group of `expect` calls.                                   |
| `typescript/unbound-method` on `render()` results             | Keep the result object (`screen.getByRole(...)`) instead of destructuring methods.      |

Do not add `oxlint-disable` comments to make template code pass. Overrides in
`oxlint.config.ts` are for tool-imposed file shapes only (step 6).

### 10. Run the workspace check

From the repository root:

```sh
pnpm run check
```

This runs the script check, the lockfile check, `syncpack lint`, turbo
`build lint check-types test test:e2e`, and dependency-cruiser. To check only
the new package through turbo:

```sh
pnpm exec turbo run build lint check-types test --filter=@ryangreenup/<name>
```

If running the check changes files you did not intend to change (for example
`apps/markdown-tools-rs/Cargo.lock`), restore them before committing.

### 11. Update the docs

1. Add the package to the package list or the app table in the root `README.md`.
2. If you added a named catalog or a shared config, say why in a comment next to
   it.
