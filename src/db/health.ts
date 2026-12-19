import { DatabaseConfigError } from "@/env";
import { errorLabel } from "./error-label";

export type DatabaseHealth = "ok" | "not_configured" | "unreachable";

/** Runs `ping` with a time limit. Never throws or returns error details. */
export async function checkDatabase(
  ping: () => Promise<unknown>,
  timeoutMs = 8_000,
): Promise<DatabaseHealth> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      ping(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(Object.assign(new Error(), { code: "PING_TIMEOUT" })),
          timeoutMs,
        );
      }),
    ]);
    return "ok";
  } catch (error) {
    console.error("Database health check failed:", errorLabel(error));
    return error instanceof DatabaseConfigError
      ? "not_configured"
      : "unreachable";
  } finally {
    clearTimeout(timer);
  }
}
