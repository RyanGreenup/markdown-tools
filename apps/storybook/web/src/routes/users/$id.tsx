import type { JSX } from "@solidjs/web";

import {
  Link,
  createFileRoute,
  getRouteApi,
  notFound,
} from "@tanstack/solid-router";

import users from "../../data/users.json";

interface User {
  name: string;
  title: string;
}

const isUserId = (id: string): id is keyof typeof users =>
  Object.hasOwn(users, id);

/**
 * Fetch a user
 *
 * Loader-driven data that TanStack runs when navigation starts (and
 * caches it per params). The component renders with data ready to go, there's no
 * in-component fetching.
 *
 * The data is a local JSON module here; swap the body for any (async) API call or
 * server-side function as appropriate.
 *
 * An unknown id is a not-found, which the root route's `notFoundComponent`
 * renders.
 */
function fetchUser(id: string): User {
  if (!isUserId(id)) {
    // TanStack signals a missing resource by throwing the object notFound()
    // returns; it is not an Error subclass, and the router depends on that.
    // oxlint-disable-next-line typescript/only-throw-error
    throw notFound();
  }
  return users[id];
}

/**
 * Route API
 *
 * `getRouteApi` gives typed access to this route without referring to `Route`
 * before it is defined.
 */
const routeApi = getRouteApi("/users/$id");

function UserPage(): JSX.Element {
  // Typed by the loader's return type; reactive to param changes.
  const data = routeApi.useLoaderData();

  return (
    <section>
      <h2 class="text-lg font-medium">{data().user.name}</h2>
      <p>{data().user.title}</p>
      <p>
        <Link
          to="/users/$id"
          class="underline underline-offset-4"
          params={(prev) => ({ id: String(Number(prev.id) + 1) })}
        >
          Next user
        </Link>
      </p>
    </section>
  );
}

export const Route = createFileRoute("/users/$id")({
  // `crumb` in loader data sets the name for this page in the breadcrumb; see
  // `components/app-breadcrumb.tsx`.
  loader: ({ params }) => {
    const user = fetchUser(params.id);
    return { user, crumb: user.name };
  },
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.user.name ?? "User"} - Solid App` }],
  }),
  component: UserPage,
});
