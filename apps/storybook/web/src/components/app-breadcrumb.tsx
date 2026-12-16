import type { JSX } from "@solidjs/web";

import { Link, useMatches } from "@tanstack/solid-router";
import { For, Show } from "solid-js";

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "./ui/breadcrumb";

// A route joins the breadcrumb trail in one of two ways:
//
// - `staticData: { crumb: "Label" }` for a fixed label, or
// - a `crumb` string in its loader data, for a label that depends on what was
//   loaded (a record's name). Loader data wins when both are present.
//
// Routes with neither are skipped.
declare module "@tanstack/solid-router" {
  interface StaticDataRouteOption {
    crumb?: string;
  }
}

const loaderCrumb = (loaderData: unknown): string | undefined => {
  if (
    typeof loaderData === "object" &&
    loaderData !== null &&
    "crumb" in loaderData &&
    typeof loaderData.crumb === "string"
  ) {
    return loaderData.crumb;
  }
  return undefined;
};

interface Crumb {
  readonly label: string;
  readonly pathname: string;
}

/**
 * Breadcrumb trail for matched routes
 *
 * The outermost route is first. Ancestors are links and hide on small screens. The
 * last crumb is the current page.
 */
export function AppBreadcrumb(): JSX.Element {
  const matches = useMatches();
  const crumbs = (): Crumb[] =>
    matches().flatMap((match) => {
      const label = loaderCrumb(match.loaderData) ?? match.staticData.crumb;
      return label === undefined ? [] : [{ label, pathname: match.pathname }];
    });

  return (
    <Breadcrumb>
      <BreadcrumbList>
        <For each={crumbs()}>
          {(crumb, index) => (
            <Show
              when={index() < crumbs().length - 1}
              fallback={
                <BreadcrumbItem>
                  <BreadcrumbPage>{crumb.label}</BreadcrumbPage>
                </BreadcrumbItem>
              }
            >
              <BreadcrumbItem class="hidden md:block">
                <BreadcrumbLink as={Link} to={crumb.pathname}>
                  {crumb.label}
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator class="hidden md:block" />
            </Show>
          )}
        </For>
      </BreadcrumbList>
    </Breadcrumb>
  );
}
