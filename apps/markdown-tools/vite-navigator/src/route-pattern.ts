import { apiError, STATUS } from "./errors.js";

interface RouteParam {
  /** Name of the param, which is also the query param that fills it. */
  name: string;
  /** `true` when the segment can be left out. */
  optional: boolean;
  /** `true` when the param matches the rest of the path. */
  wildcard: boolean;
}

/** A whole path segment that is a param: `:id`, `:id?`, `*rest`, `*rest?`. */
const PARAM = /^(?<kind>[:*])(?<name>\w+)(?<optional>\?)?$/u;

/**
 * Read one path segment as a param.
 *
 * @param segment - A segment of a route pattern, without slashes.
 * @returns The param, or `undefined` when the segment is literal text.
 */
const parseParam = (segment: string): RouteParam | undefined => {
  const groups = PARAM.exec(segment)?.groups;

  return groups?.["name"] === undefined
    ? undefined
    : {
        name: groups["name"],
        optional: groups["optional"] !== undefined,
        wildcard: groups["kind"] === "*",
      };
};

/**
 * List the params of a route pattern.
 *
 * @param pattern - A route pattern, such as `/users/:id`.
 * @returns The params, in path order.
 */
const paramsOf = (pattern: string): RouteParam[] =>
  pattern.split("/").flatMap((segment) => parseParam(segment) ?? []);

/**
 * Fill a route pattern from query params that have the same names.
 *
 * Each value is URL-encoded. A wildcard value can contain slashes, which stay
 * as path separators.
 *
 * @param pattern - A route pattern, such as `/users/:id`.
 * @param query - The query params that hold the values.
 * @returns A concrete path, such as `/users/1`.
 * @throws {ApiError} 400 when a required param is absent or a value is unsafe.
 */
const fillPattern = (pattern: string, query: URLSearchParams): string => {
  const missing: string[] = [];
  const segments = pattern.split("/").flatMap((segment) => {
    const param = parseParam(segment);
    if (param === undefined) {
      return [segment];
    }
    const value = query.get(param.name) ?? "";
    if (value === "") {
      if (!param.optional) {
        missing.push(param.name);
      }
      // An absent optional param drops its whole segment.
      return [];
    }
    const parts = param.wildcard ? value.split("/") : [value];
    if (parts.some((part) => part === "" || part === "." || part === "..")) {
      throw apiError({
        code: "invalid_param",
        details: { param: param.name },
        message: `Invalid value for "${param.name}"`,
        status: STATUS.badRequest,
      });
    }

    return parts.map((part) => encodeURIComponent(part));
  });
  if (missing.length > 0) {
    throw apiError({
      code: "missing_params",
      details: { missing },
      message: `Missing route params: ${missing.join(", ")}`,
      status: STATUS.badRequest,
    });
  }
  const path = segments.join("/");

  return path === "" ? "/" : path;
};

export { fillPattern, paramsOf };
export type { RouteParam };
