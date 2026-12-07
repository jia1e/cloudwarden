export type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429 | 500 | 503;

export interface ValidationIssue {
  path: string;
  message: string;
}

/** Vaultwarden ApiErrorResponse 的完整结构。 */
export interface ApiErrorBody {
  message: string;
  validationErrors: Record<string, string[]>;
  errorModel: { message: string; object: "error" };
  error: "";
  error_description: "";
  exceptionMessage: null;
  exceptionStackTrace: null;
  innerExceptionMessage: null;
  object: "error";
}

function buildBody(message: string, issues?: ValidationIssue[]): ApiErrorBody {
  const validationErrors: Record<string, string[]> = {};
  if (issues && issues.length > 0) {
    for (const issue of issues) {
      const key = issue.path.length > 0 ? issue.path : "";
      (validationErrors[key] ??= []).push(issue.message);
    }
  } else {
    validationErrors[""] = [message];
  }

  return {
    message,
    validationErrors,
    errorModel: { message, object: "error" },
    error: "",
    error_description: "",
    exceptionMessage: null,
    exceptionStackTrace: null,
    innerExceptionMessage: null,
    object: "error",
  };
}

/**
 * Application error with an explicit HTTP status and a Vaultwarden-compatible
 * error body. Unexpected errors never expose internals.
 */
export class ApiError extends Error {
  readonly status: ErrorStatus;
  readonly body: ApiErrorBody;

  constructor(status: ErrorStatus, body: ApiErrorBody | string) {
    const message = typeof body === "string" ? body : body.message;
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = typeof body === "string" ? buildBody(body) : body;
  }

  static badRequest(message = "Bad Request", issues?: ValidationIssue[]): ApiError {
    return new ApiError(400, buildBody(message, issues));
  }

  static unauthorized(message = "Unauthorized"): ApiError {
    return new ApiError(401, buildBody(message));
  }

  static forbidden(message = "Forbidden"): ApiError {
    return new ApiError(403, buildBody(message));
  }

  static notFound(message = "Not Found"): ApiError {
    return new ApiError(404, buildBody(message));
  }

  static conflict(message = "Conflict"): ApiError {
    return new ApiError(409, buildBody(message));
  }
}
