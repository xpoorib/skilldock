/**
 * Typed error hierarchy shared by every SkillDock package and app.
 *
 * Each error carries a stable machine-readable `code` that the MCP layer maps
 * to tool error results and the REST layer maps to HTTP status codes.
 */
export type ErrorCode =
  | "INVALID_INPUT"
  | "VALIDATION_FAILED"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "PATH_TRAVERSAL"
  | "SECURITY_SCAN_BLOCKED"
  | "LIMIT_EXCEEDED"
  | "UPSTREAM_ERROR"
  | "INTERNAL";

const DEFAULT_STATUS: Record<ErrorCode, number> = {
  INVALID_INPUT: 400,
  VALIDATION_FAILED: 422,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  PATH_TRAVERSAL: 400,
  SECURITY_SCAN_BLOCKED: 422,
  LIMIT_EXCEEDED: 413,
  UPSTREAM_ERROR: 502,
  INTERNAL: 500,
};

export interface SkillDockErrorOptions {
  status?: number;
  details?: unknown;
  cause?: unknown;
  /** Seconds until the client may retry (rate limiting). */
  retryAfterSeconds?: number;
}

export class SkillDockError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;
  readonly retryAfterSeconds?: number;

  constructor(code: ErrorCode, message: string, options: SkillDockErrorOptions = {}) {
    super(message);
    this.name = "SkillDockError";
    this.code = code;
    this.status = options.status ?? DEFAULT_STATUS[code];
    if (options.details !== undefined) {
      this.details = options.details;
    }
    if (options.retryAfterSeconds !== undefined) {
      this.retryAfterSeconds = options.retryAfterSeconds;
    }
    if (options.cause !== undefined) {
      this.cause = options.cause;
    }
  }

  static is(error: unknown): error is SkillDockError {
    return error instanceof SkillDockError;
  }

  /** Wraps an unknown thrown value into an INTERNAL SkillDockError. */
  static wrap(error: unknown, message = "Internal error"): SkillDockError {
    if (SkillDockError.is(error)) {
      return error;
    }
    return new SkillDockError("INTERNAL", message, { cause: error });
  }
}

export const invalidInput = (message: string, details?: unknown): SkillDockError =>
  new SkillDockError("INVALID_INPUT", message, { details });

export const validationFailed = (message: string, details?: unknown): SkillDockError =>
  new SkillDockError("VALIDATION_FAILED", message, { details });

export const unauthorized = (message = "Authentication required"): SkillDockError =>
  new SkillDockError("UNAUTHORIZED", message);

export const forbidden = (message = "Not allowed"): SkillDockError =>
  new SkillDockError("FORBIDDEN", message);

export const notFound = (message = "Not found"): SkillDockError =>
  new SkillDockError("NOT_FOUND", message);

export const conflict = (message: string, details?: unknown): SkillDockError =>
  new SkillDockError("CONFLICT", message, { details });

export const rateLimited = (
  message: string,
  retryAfterSeconds?: number,
): SkillDockError =>
  new SkillDockError(
    "RATE_LIMITED",
    message,
    retryAfterSeconds !== undefined ? { retryAfterSeconds } : {},
  );

export const pathTraversal = (message: string, details?: unknown): SkillDockError =>
  new SkillDockError("PATH_TRAVERSAL", message, { details });

export const securityScanBlocked = (message: string, details?: unknown): SkillDockError =>
  new SkillDockError("SECURITY_SCAN_BLOCKED", message, { details });

export const limitExceeded = (message: string, details?: unknown): SkillDockError =>
  new SkillDockError("LIMIT_EXCEEDED", message, { details });

export const upstreamError = (message: string, details?: unknown, cause?: unknown): SkillDockError =>
  new SkillDockError("UPSTREAM_ERROR", message, { details, cause });

export const internal = (message: string, cause?: unknown): SkillDockError =>
  new SkillDockError("INTERNAL", message, { cause });
