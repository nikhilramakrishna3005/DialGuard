import { z } from "zod";

const postgresUrl = z.url({ protocol: /^postgres(ql)?$/ });

export class DatabaseConfigError extends Error {
  override name = "DatabaseConfigError";
}

/** Error messages name the variable only; they never include its value. */
export function readDatabaseUrl(
  name: "DATABASE_URL" | "TEST_DATABASE_URL",
  env: Record<string, string | undefined> = process.env,
): string {
  const value = env[name];
  if (!value) throw new DatabaseConfigError(`${name} is not set`);
  if (!postgresUrl.safeParse(value).success) {
    throw new DatabaseConfigError(`${name} is not a valid PostgreSQL URL`);
  }
  return value;
}

/**
 * Demo mode enables the API, its demo identity header and simulated call times.
 * It is off unless set to exactly "true".
 */
export function isDemoMode(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.DEMO_MODE === "true";
}
