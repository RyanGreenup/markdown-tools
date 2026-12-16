import type { JSX } from "@solidjs/web";

import { Outlet, createFileRoute } from "@tanstack/solid-router";

/**
 * The layout route for the /users section.
 *
 * Owns what every page in the section shares: the section heading and the
 * "Users" breadcrumb. The list (`index.tsx`) and the detail page (`$id.tsx`)
 * render into its outlet.
 */
function UsersLayout(): JSX.Element {
  return (
    <div class="flex flex-col gap-4">
      <h1 class="text-2xl font-semibold tracking-tight">Users</h1>
      <Outlet />
    </div>
  );
}

export const Route = createFileRoute("/users")({
  staticData: { crumb: "Users" },
  component: UsersLayout,
});
