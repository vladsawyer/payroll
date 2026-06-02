/**
 * Typed service errors for the foundation epic (INV-14). Routes `throw` these;
 * the app-level `onError` handler (app.ts) maps `.status` + `.toResponse()` to
 * an HTTP response. Each carries a numeric `.status` and a JSON `.toResponse()`.
 */

/** JSON body shape an error serialises to. */
export type ErrorBody = Record<string, unknown>;

/** Base class so `app.onError` can detect & serialise any service error. */
export abstract class ServiceError extends Error {
  abstract readonly status: number;
  abstract toResponse(): ErrorBody;
}

/**
 * 409 Conflict (INV-14). Raised by the compound-guard when the optimistic
 * version / status precondition fails. Carries the freshly re-read row so the
 * client can reconcile.
 */
export class ConflictError extends ServiceError {
  readonly status = 409 as const;
  constructor(public readonly currentState: unknown) {
    super('Conflict');
    this.name = 'ConflictError';
  }
  toResponse(): ErrorBody {
    return { current_state: this.currentState };
  }
}

/** 404 Not Found. Raised when a guarded row no longer exists. */
export class NotFoundError extends ServiceError {
  readonly status = 404 as const;
  constructor(message = 'Not Found') {
    super(message);
    this.name = 'NotFoundError';
  }
  toResponse(): ErrorBody {
    return { error: this.message };
  }
}

/**
 * 428 Precondition Required. Raised when a PATCH lacks/has a malformed
 * `If-Match` version header (optimistic concurrency is mandatory).
 */
export class PreconditionRequiredError extends ServiceError {
  readonly status = 428 as const;
  constructor(message = 'If-Match precondition required') {
    super(message);
    this.name = 'PreconditionRequiredError';
  }
  toResponse(): ErrorBody {
    return { error: this.message };
  }
}

/** 422 Unprocessable Entity. Domain/validation failure. */
export class ValidationError extends ServiceError {
  readonly status = 422 as const;
  constructor(
    message = 'Validation failed',
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'ValidationError';
  }
  toResponse(): ErrorBody {
    return this.details === undefined
      ? { error: this.message }
      : { error: this.message, details: this.details };
  }
}
