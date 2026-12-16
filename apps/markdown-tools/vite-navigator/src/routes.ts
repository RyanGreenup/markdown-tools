import { PageFileSystemRouter } from "filesystem-routing";
import path from "node:path";
import { normalizePath } from "vite";

import type { RouteParam } from "./route-pattern.js";

import { apiError, STATUS } from "./errors.js";
import { fillPattern, paramsOf } from "./route-pattern.js";

interface NavigatorRoute {
  /** Route file, relative to the Vite root, with forward slashes. */
  file: string;
  /** The params of the pattern, in path order. */
  params: RouteParam[];
  /** Route pattern, such as `/users/:id`. */
  path: string;
}

interface RouteLocation {
  /** The Vite `base`, which starts and ends with a slash. */
  base: string;
  /** Extensions of the route files, without a dot. */
  extensions: readonly string[];
  /** The Vite root, as an absolute path. */
  root: string;
  /** Route directory, relative to the root. */
  routesDir: string;
}

interface Target {
  /** The path with the Vite `base` in front: what a page navigates to. */
  href: string;
  /** The route pattern with its params filled. */
  path: string;
}

/**
 * Scan the route directory.
 *
 * Each request scans again, so the answer is never stale.
 *
 * @param location - Where the routes are.
 * @returns Each page route with its file, in scan order.
 */
const scanRoutes = async (
  location: Readonly<RouteLocation>,
): Promise<NavigatorRoute[]> => {
  const router = new PageFileSystemRouter({
    dir: path.resolve(location.root, location.routesDir),
    extensions: [...location.extensions],
  });
  const entries = await router.getRoutes();

  return entries.flatMap((entry) => {
    const source = entry.$component?.src;

    return source === undefined
      ? []
      : [
          {
            file: normalizePath(path.relative(location.root, source)),
            params: paramsOf(entry.path),
            path: entry.path,
          },
        ];
  });
};

/**
 * Find the route that `?file=` or `?route=` names, and fill its params.
 *
 * @param location - Where the routes are.
 * @param query - The query params of the request.
 * @returns The concrete path of the route.
 * @throws {ApiError} 400 or 404 when the query does not name one known route.
 */
const resolveTarget = async (
  location: Readonly<RouteLocation>,
  query: URLSearchParams,
): Promise<Target> => {
  const { base, root } = location;
  const file = query.get("file") ?? "";
  const pattern = query.get("route") ?? "";
  if ((file === "") === (pattern === "")) {
    throw apiError({
      code: "bad_request",
      message: "Pass exactly one of ?file= or ?route=",
      status: STATUS.badRequest,
    });
  }
  const key = normalizePath(path.relative(root, path.resolve(root, file)));
  const routes = await scanRoutes(location);
  const route = routes.find((candidate) =>
    file === "" ? candidate.path === pattern : candidate.file === key,
  );
  if (route === undefined) {
    throw apiError({
      code: "unknown_route",
      details: file === "" ? { route: pattern } : { file },
      message: "No such route",
      status: STATUS.notFound,
    });
  }
  const filled = fillPattern(route.path, query);

  return { href: base.replace(/\/$/u, "") + filled, path: filled };
};

export { resolveTarget, scanRoutes };
export type { NavigatorRoute, RouteLocation };
