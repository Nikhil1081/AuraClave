export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  /** Set false for errors that must not be echoed verbatim to clients. */
  readonly expose: boolean;

  constructor(status: number, message: string, options: { code?: string; details?: unknown; expose?: boolean } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = options.code ?? defaultCode(status);
    this.details = options.details;
    this.expose = options.expose ?? status < 500;
  }

  static badRequest(message = "Invalid request.", details?: unknown) {
    return new ApiError(400, message, { code: "bad_request", details });
  }
  static unauthorized(message = "Please sign in to continue.") {
    return new ApiError(401, message, { code: "unauthorized" });
  }
  static forbidden(message = "You do not have permission to do that.") {
    return new ApiError(403, message, { code: "forbidden" });
  }
  static notFound(message = "Not found.") {
    return new ApiError(404, message, { code: "not_found" });
  }
  static conflict(message = "That already exists.") {
    return new ApiError(409, message, { code: "conflict" });
  }
  static tooMany(message = "Too many requests. Please slow down.") {
    return new ApiError(429, message, { code: "rate_limited" });
  }
  /**
   * For an integration that is not configured — distinct from a crash.
   * expose is forced on: the default for a 5xx is to hide the message, but
   * this one carries the setup instructions the caller needs, and it leaks
   * nothing internal.
   */
  static unavailable(message: string, details?: unknown) {
    return new ApiError(503, message, { code: "service_unavailable", details, expose: true });
  }
  static internal(message = "Something went wrong on our side.") {
    return new ApiError(500, message, { code: "internal_error", expose: false });
  }
}

function defaultCode(status: number): string {
  switch (status) {
    case 400: return "bad_request";
    case 401: return "unauthorized";
    case 403: return "forbidden";
    case 404: return "not_found";
    case 409: return "conflict";
    case 429: return "rate_limited";
    case 503: return "service_unavailable";
    default: return status >= 500 ? "internal_error" : "error";
  }
}
