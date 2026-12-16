## Adding Solid UI to a Solid 2.0 app

> [!NOTE]
> [Solid-UI][^@1864424] is a thin wrapper over [UI-SDK] [^@a4fba8a] [^e7385b7],
> so it's a reasonably safe bet.

[^e7385b7]:
    Which I've found much more compatible with Solid-JS v2 than
    [Zag.JS][^@82b7df1] as of 2026-12-07

[^@82b7df1]:
    Zag - Rapidly build UI components without sweating over the logic. (n.d.).
    Zag - Rapidly Build UI Components without Sweating over the Logic. Retrieved
    December 10, 2026, from https://zagjs.com/

[Zag.JS]: https://zagjs.com/

[^@1864424]:
    Vite. (n.d.). Solid UI. Retrieved December 10, 2026, from
    https://www.solid-ui.com/docs/installation/vite/

[Solid-UI]: https://www.solid-ui.com/docs/installation/vite/

[^@a4fba8a]:
    UI SDK. (n.d.). UI SDK. Retrieved December 10, 2026, from
    https://ui-sdk.dev/

[UI-SDK]: https://ui-sdk.dev/

Use this guide to add
[Solid UI](https://www.solid-ui.com/docs/installation/vite/) to a Solid 2.0 +
Vite app in this workspace. Solid UI copies styled components into your app with
its CLI, `solidui-cli`. The components are built on
[UI SDK](https://ui-sdk.dev/) and styled with Tailwind CSS v4.

The finished example is `apps/storybook/web`. It uses TanStack Router, so its
pages live in `src/routes/`.

Before you start, the app must:

- Use Solid 2.0 (`solid-js` from the `solid2` catalog).
- Build with Vite and `@solidjs/vite-plugin`.
- Pass `pnpm run check` (see [aligning-a-package.md](aligning-a-package.md)).

Run every command below from the app directory, for example
`apps/storybook/web`.

### 1. Add Tailwind CSS

Skip this step if the app already uses Tailwind CSS v4.

1. Add Tailwind to `devDependencies` in `package.json`. Both packages are
   already in the root catalog, so use `catalog:`:

   ```json
   {
     "devDependencies": {
       "@tailwindcss/vite": "catalog:",
       "tailwindcss": "catalog:"
     }
   }
   ```

2. Run `pnpm install`.
3. Add the Tailwind plugin to `vite.config.ts`, after `solid()`:

   ```ts
   import solid from "@solidjs/vite-plugin";
   import tailwindcss from "@tailwindcss/vite";

   // ...
   plugins: [
     tanstackRouter({ target: "solid", autoCodeSplitting: true }),
     solid({ start: true, diagnostics: true }),
     tailwindcss(),
   ],
   ```

4. Import Tailwind at the top of the global stylesheet (`src/App.css`):

   ```css
   @import "tailwindcss";
   ```

   Tailwind's base styles reset some browser defaults, so check that the
   existing pages still look right.

### 2. Run `init`

Run the CLI with `pnpm dlx`, so it installs packages with pnpm:

```sh
pnpm dlx solidui-cli@latest init --yes --css src/App.css
```

- `--yes` skips the prompts. It uses the Nova preset and the `~` import alias.
  To use a theme from <https://www.solid-ui.com/create>, add `--preset <code>`.
- `--css` names the stylesheet that imports Tailwind.

`init` makes these changes:

| File                  | Change                                                         |
| --------------------- | -------------------------------------------------------------- |
| `components.json`     | New. Stores the style, preset and import aliases.              |
| `src/solid-ui.css`    | New. The theme. Do not edit it; `init --force` rewrites it.    |
| `src/App.css`         | Adds `@layer ui-sdk;` and `@import "./solid-ui.css";`.         |
| `src/lib/utils.ts`    | New. The `cn` class-name helper.                               |
| `tsconfig.json`       | Adds `"paths": { "~/*": ["./src/*"] }`.                        |
| `vite.config.ts`      | Adds `resolve: { tsconfigPaths: true }`.                       |
| `package.json`        | Adds `clsx`, `tailwind-merge`, `class-variance-authority`, ... |
| `pnpm-workspace.yaml` | Adds the new packages to the root catalog.                     |

Because the workspace uses `catalogMode: strict`, pnpm writes new packages as
`catalog:` in `package.json` and adds their versions to the root catalog. You do
not need to move them by hand.

Check the result:

- If `vite.config.ts` has no `resolve: { tsconfigPaths: true }`, add it. The CLI
  skips configs it cannot edit safely, for example one built with `mergeConfig`.
- If `init` stops because `solid-js` or `tailwindcss` is newer than the tested
  versions, do not downgrade. Wait for a newer CLI release.

### 3. Add components

Add the components you need by name:

```sh
pnpm dlx solidui-cli@latest add card button badge --yes
```

The CLI writes one file per component to `src/components/ui/` and installs the
packages they need (for these three, `@ui-sdk/core` and `@ui-sdk/solid`). Find
other component names at <https://www.solid-ui.com/docs/components/>.

Some components bring others with them. `add sidebar` also writes `input`,
`separator`, `sheet`, `skeleton` and `tooltip`, plus the hook
`src/hooks/use-mobile.ts`. The hook is vendored too, so it is listed in the
oxlint ignore patterns beside `src/components/ui/**`. If the CLI then fails on
`pnpm add @ui-sdk/...` with `ERR_PNPM_CATALOG_VERSION_MISMATCH`, the files are
already written and the catalog already holds a newer version; no action is
needed.

To update a component from the registry later, commit first, then run
`add <name> --overwrite` and review the diff. Without `--overwrite`, `add` keeps
any file you changed.

`apps/storybook/web` has one local patch to a vendored file: `SidebarProvider`
in `src/components/ui/sidebar.tsx` takes a `keyboardShortcut` prop, so the app
state can set the key that toggles the sidebar. `add sidebar --overwrite`
removes it. `src/components/sidebar-shortcut.test.tsx` and the type check then
fail; put back the lines marked `LOCAL PATCH` in the diff.

### 4. Exclude the vendored files from oxlint

The generated files do not follow the shared oxlint rules (for example, they
have no explicit return types). Do not edit them to fix this, because
`add --overwrite` replaces your edits. Exclude them in `oxlint.config.ts`
instead:

```ts
const additionalIgnorePatterns = ["src/components/ui/**", "src/lib/utils.ts"];

export default defineConfig({
  extends: [solid, vite, tanstackRouter],
  ignorePatterns: ["src/routeTree.gen.ts", ...additionalIgnorePatterns],
  // ...
});
```

Keep the pattern narrow. Put only CLI-generated components in
`src/components/ui/`. Put components that wrap or extend them somewhere else, so
they are still linted.

Then run `pnpm run format`. oxfmt reformats the generated files. Because the CLI
now sees them as changed, later `add --yes` runs keep your copies; use
`--overwrite` to update them.

### 5. Use the components

Import components through the `~` alias. In a Solid 2.0 app, import `JSX` from
`@solidjs/web`, not from `solid-js`.

```tsx
import type { JSX } from "@solidjs/web";

import { createFileRoute } from "@tanstack/solid-router";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";

function Components(): JSX.Element {
  return (
    <main>
      <Badge variant="secondary">New</Badge>
      <Card class="max-w-sm">
        <CardHeader>
          <CardTitle>Project Overview</CardTitle>
          <CardDescription>Track progress and recent activity.</CardDescription>
        </CardHeader>
        <CardContent>Your design system is ready.</CardContent>
        <CardFooter class="gap-2">
          <Button>Save</Button>
          <Button variant="outline">Cancel</Button>
        </CardFooter>
      </Card>
    </main>
  );
}

export const Route = createFileRoute("/components")({
  component: Components,
});
```

The full example is `apps/storybook/web/src/routes/components.tsx`. It is linked
from the nav in `src/routes/__root.tsx`.

### 6. Verify

1. In the app directory, run:

   ```sh
   pnpm run check-types
   pnpm run lint
   pnpm test
   pnpm run build
   ```

2. Run `pnpm dev` and open the page. Check that the components use the theme
   (rounded card, dark primary button) and that they respond to clicks.
3. Run `pnpm run check` at the repository root.

In development, the browser console may show `RUN_WITH_ANCESTOR_OWNER` warnings
from `src/components/ui/button.tsx`. They come from Solid's development checks
on the vendored UI SDK button, not from your code, and they do not break
anything.

### Troubleshooting

| Problem                                             | Fix                                                                                                             |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `Failed to resolve import "~/components/ui/..."`    | Add `resolve: { tsconfigPaths: true }` to `vite.config.ts` and check the `~/*` path in `tsconfig.json`.         |
| `Module "solid-js" has no exported member 'JSX'`    | Import `JSX` from `@solidjs/web`.                                                                               |
| `"/new-route"` not assignable to `FileRoutesByPath` | Run `pnpm dev` or `pnpm run build` once to regenerate `src/routeTree.gen.ts`.                                   |
| Components render without styles                    | Check that `src/App.css` imports both `tailwindcss` and `./solid-ui.css`, and that `App.tsx` imports `App.css`. |
| oxlint errors in `src/components/ui/`               | Check that `ignorePatterns` includes the vendored files (step 4).                                               |
