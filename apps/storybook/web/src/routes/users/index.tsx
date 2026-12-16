import type { JSX } from "@solidjs/web";

import { Link, createFileRoute } from "@tanstack/solid-router";
import { For } from "solid-js";

import users from "../../data/users.json";

/**
 * The index route for /users
 *
 * The page shown at the section root, inside the layout from `route.tsx`.
 *
 * It doesn't add any breadcrumbs; the layout's "Users" crumb is the current page
 * here.
 */
function UsersIndex(): JSX.Element {
  return (
    <ul>
      <For each={Object.entries(users)}>
        {([id, user]) => (
          <li>
            <Link
              to="/users/$id"
              params={{ id }}
              class="underline underline-offset-4"
            >
              {user.name}
            </Link>
          </li>
        )}
      </For>
    </ul>
  );
}

export const Route = createFileRoute("/users/")({
  head: () => ({ meta: [{ title: "Users - Solid App" }] }),
  component: UsersIndex,
});
