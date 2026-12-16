import type { ApiError } from "./generated/navigator.js";

/** What a request function passes to `navigatorFetch`. */
interface NavigatorFetchOptions extends RequestInit {
  /** URL of the route API, such as `http://localhost:5173/__routes`. */
  baseUrl?: string;
  /** How to read the body of the response. Defaults to `json`. */
  responseType?: "json" | "text";
}

interface NavigatorApiErrorInput {
  /** The `error` object of the response. */
  error: ApiError["error"];
  /** The HTTP status of the response. */
  status: number;
}

/** The route API answered a request with an error. */
class NavigatorApiError extends Error {
  /** A stable identifier to branch on, such as `unknown_route`. */
  public readonly code: string;
  /** The other fields of the error, such as `missing`. */
  public readonly details: Readonly<Record<string, unknown>>;
  /** The HTTP status of the response. */
  public readonly status: number;

  public constructor(input: Readonly<NavigatorApiErrorInput>) {
    const { code, message, ...details } = input.error;
    super(message);
    this.name = "NavigatorApiError";
    this.code = code;
    this.details = details;
    this.status = input.status;
  }
}

/**
 * Tell whether a response body is the error body of the route API.
 *
 * @param body - A parsed JSON body.
 * @returns `true` when the body is `{ error: { code, message } }`.
 */
const isApiError = (body: unknown): body is ApiError => {
  if (typeof body !== "object" || body === null || !("error" in body)) {
    return false;
  }
  const { error } = body;

  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    "message" in error &&
    typeof error.message === "string"
  );
};

/**
 * Read the body of a response as JSON.
 *
 * @param response - A response of the route API.
 * @returns The parsed body, or `undefined` when the body is not JSON.
 */
const readJson = async (response: Response): Promise<unknown> => {
  const type = response.headers.get("content-type") ?? "";
  if (!type.includes("application/json")) {
    return undefined;
  }
  const body: unknown = await response.json();

  return body;
};

/**
 * Send one request to the route API. The generated functions call this.
 *
 * @param url - The path of the endpoint, with its query, such as `/reload`.
 * @param options - The `fetch` options, the base URL, and the body type.
 * @returns The body of the response.
 * @throws {NavigatorApiError} When the API answers with an error, or with a
 *   body that is not the expected type.
 */
const navigatorFetch = async <T>(
  url: string,
  options: Readonly<NavigatorFetchOptions> = {},
): Promise<T> => {
  const { baseUrl = "", responseType = "json", ...init } = options;
  const response = await fetch(baseUrl.replace(/\/$/u, "") + url, init);
  const body = await readJson(response);
  if (isApiError(body)) {
    throw new NavigatorApiError({ error: body.error, status: response.status });
  }
  if (body === undefined && responseType === "text") {
    // The status of a page is the status of the response, so a 404 page is
    // still an answer.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the OpenAPI document types the body of a text endpoint as `string`
    return (await response.text()) as T;
  }
  if (body === undefined || responseType === "text" || !response.ok) {
    throw new NavigatorApiError({
      error: {
        code: "invalid_response",
        message: `${url} answered ${String(response.status)} with an unexpected body. Is the base URL the route API of vite-navigator?`,
      },
      status: response.status,
    });
  }

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the OpenAPI document types the body, and the server serializes with the same schema
  return body as T;
};

export { NavigatorApiError, navigatorFetch };
export type { NavigatorFetchOptions };
