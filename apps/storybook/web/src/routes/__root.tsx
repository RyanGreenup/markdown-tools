import { HeadContent, Outlet, createRootRoute } from "@tanstack/solid-router";

import { AppShell } from "../components/app-shell";

// The root route: the site-wide layout every route renders inside, plus the
// not-found boundary. <HeadContent /> renders whatever the matched routes
// declare in their `head` options (titles here).
export const Route = createRootRoute({
  head: () => ({ meta: [{ title: "Solid App" }] }),
  component: () => (
    <>
      <HeadContent />
      <AppShell>
        <Outlet />
      </AppShell>
    </>
  ),
  notFoundComponent: () => (
    <div>
      <h1>Page Not Found</h1>
      <p>
        Visit{" "}
        <a
          href="https://docs.solidjs.com"
          target="_blank"
          rel="noreferrer"
          class="underline underline-offset-4"
        >
          docs.solidjs.com
        </a>{" "}
        to learn how to build Solid apps.
      </p>
    </div>
  ),
});
