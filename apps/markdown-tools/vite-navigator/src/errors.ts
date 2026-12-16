interface ApiErrorInput {
  /** A stable identifier that a consumer can branch on. */
  code: string;
  /** More fields to put in the error object. */
  details?: Readonly<Record<string, unknown>>;
  /** A sentence that tells a person what went wrong. */
  message: string;
  /** The HTTP status of the response. */
  status: number;
}

/** The body of an error response. */
interface ApiErrorBody {
  error: Record<string, unknown> & { code: string; message: string };
}

/** The HTTP statuses that the API answers an error with. */
const STATUS = {
  badGateway: 502,
  badRequest: 400,
  forbidden: 403,
  internal: 500,
  notFound: 404,
  ok: 200,
  unavailable: 503,
} as const;

/** An error that the consumer caused or can act on. */
class ApiError extends Error {
  public readonly code: string;
  public readonly details: Readonly<Record<string, unknown>>;
  public readonly status: number;

  public constructor(input: Readonly<ApiErrorInput>) {
    super(input.message);
    this.name = "ApiError";
    this.code = input.code;
    this.details = input.details ?? {};
    this.status = input.status;
  }
}

/**
 * Build an error that the consumer caused or can act on.
 *
 * The error handler of the API answers a thrown `ApiError` with its status,
 * so the consumer receives `{ error: { code, message, ...details } }`.
 *
 * @param input - The status, the code, the message, and any details.
 * @returns The error to throw.
 */
const apiError = (input: Readonly<ApiErrorInput>): ApiError =>
  new ApiError(input);

/**
 * Build the body of an error response.
 *
 * @param input - The code, the message, and any details.
 * @returns The body, as the `ApiError` schema describes it.
 */
const errorBody = (
  input: Readonly<Omit<ApiErrorInput, "status">>,
): ApiErrorBody => ({
  error: { ...input.details, code: input.code, message: input.message },
});

export { ApiError, apiError, errorBody, STATUS };
