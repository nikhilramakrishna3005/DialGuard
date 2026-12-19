import { errorLabel } from "@/db/error-label";

/** An expected failure, with the HTTP status the API returns for it. */
export class ServiceError extends Error {
  override name = "ServiceError";
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 422,
    readonly code: string,
    message: string,
    readonly retryable = false,
    readonly issues?: { path: string; message: string }[],
  ) {
    super(message);
  }
}

/**
 * The same error whether a record doesn't exist or belongs to another tenant,
 * so ids can't be probed.
 */
export const notFound = (what: string) =>
  new ServiceError(404, "not_found", `${what} not found`);

// Lock timeout, deadlock and serialization failure. Postgres has rolled back,
// so the same request can be sent again.
const RETRYABLE = new Set(["55P03", "40P01", "40001"]);

/** Turns retryable database errors into a 409 and leaves others alone. */
export function toServiceError(error: unknown): unknown {
  return !(error instanceof ServiceError) && RETRYABLE.has(errorLabel(error))
    ? new ServiceError(
        409,
        "lock_timeout",
        "Another operation is in progress. Nothing was recorded. Try again with the same request.",
        true,
      )
    : error;
}
