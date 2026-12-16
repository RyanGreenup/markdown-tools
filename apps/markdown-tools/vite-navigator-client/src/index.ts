import type {
  GetHtmlParams,
  NavigateParams,
  Navigation,
  Reload,
  RouteListing,
} from "./generated/navigator.js";

import {
  getHtml,
  listRoutes,
  navigate,
  reload,
} from "./generated/navigator.js";

interface NavigatorClientOptions {
  /**
   * URL of the route API: the origin of the Vite server, its `base`, and
   * `__routes`. For example `http://localhost:5173/__routes`.
   */
  baseUrl: string;
}

/** The route API of one Vite server. Each method rejects with a `NavigatorApiError`. */
interface NavigatorClient {
  /** Return the HTML that the server sends for a route. */
  getHtml: (
    target: Readonly<GetHtmlParams>,
    init?: RequestInit,
  ) => Promise<string>;
  /** List each route file with its pattern and params. */
  listRoutes: (init?: RequestInit) => Promise<RouteListing>;
  /** Send every open page to a route. */
  navigate: (
    target: Readonly<NavigateParams>,
    init?: RequestInit,
  ) => Promise<Navigation>;
  /** Fully reload every open page. */
  reload: (init?: RequestInit) => Promise<Reload>;
}

/**
 * Build a client for the route API that `vite-navigator` serves.
 *
 * A target names a route with `file` or `route`, and fills its dynamic
 * segments with `params`: `{ route: "/users/:id", params: { id: "1" } }`.
 *
 * @param options - Where the route API is.
 * @returns The client.
 */
const createNavigatorClient = (
  options: Readonly<NavigatorClientOptions>,
): NavigatorClient => {
  const { baseUrl } = options;

  return {
    getHtml: (target, init) =>
      getHtml(target, { ...init, baseUrl, responseType: "text" }),
    listRoutes: (init) => listRoutes({ ...init, baseUrl }),
    navigate: (target, init) => navigate(target, { ...init, baseUrl }),
    reload: (init) => reload({ ...init, baseUrl }),
  };
};

export { createNavigatorClient };
export { NavigatorApiError } from "./fetcher.js";
export type { NavigatorClient, NavigatorClientOptions };
export type {
  GetHtmlParams,
  NavigateParams,
  Navigation,
  NavigatorRoute,
  Reload,
  RouteListing,
  RouteParam,
} from "./generated/navigator.js";
