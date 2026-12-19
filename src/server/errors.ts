import { errorLabel } from "@/db/error-label";

/** An expected failure, with the HTTP status the API returns for it. */
export class ServiceError extends Error {
  override name = "ServiceError";
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429 | 503,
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

/** No session, or one that is expired, altered or no longer has a workspace. */
export const sessionRequired = () =>
  new ServiceError(401, "session_required", "Enter the access code to continue");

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
