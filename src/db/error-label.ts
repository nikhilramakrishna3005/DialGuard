/**
 * A label that is safe to log. Driver error messages can contain host names,
 * so only the error code or class name is used.
 */
export function errorLabel(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    if ("code" in error && typeof error.code === "string") return error.code;
    if (error instanceof Error) {
      // Drizzle wraps driver errors and keeps the original as the cause.
      return error.cause ? errorLabel(error.cause) : error.name;
    }
    // The WebSocket driver rejects with an ErrorEvent that holds the error.
    if ("error" in error) return errorLabel(error.error);
  }
  return "UnknownError";
}
