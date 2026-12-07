export type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429 | 500;

export interface ValidationIssue {
  path: string;
  message: string;
}

export interface ApiErrorBody {
  error: string;
  issues?: ValidationIssue[];
}

/**
 * Application error with an explicit HTTP status and a body that is safe to
 * return to clients. Unexpected errors never expose internals.
 */
export class ApiError extends Error {
  readonly status: ErrorStatus;
  readonly body: ApiErrorBody;

  constructor(status: ErrorStatus, body: ApiErrorBody) {
    super(body.error);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }

  static badRequest(message = "Bad Request", issues?: ValidationIssue[]): ApiError {
    return new ApiError(400, issues ? { error: message, issues } : { error: message });
  }

  static unauthorized(message = "Unauthorized"): ApiError {
    return new ApiError(401, { error: message });
  }

  static forbidden(message = "Forbidden"): ApiError {
    return new ApiError(403, { error: message });
  }

  static notFound(message = "Not Found"): ApiError {
    return new ApiError(404, { error: message });
  }

  static conflict(message = "Conflict"): ApiError {
    return new ApiError(409, { error: message });
  }
}
