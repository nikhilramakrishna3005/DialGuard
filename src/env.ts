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

// A long code is the real defense against guessing. Attempt limits only slow it.
const demoAccessSchema = z
  .object({
    accessCode: z.string().min(12).max(200),
    secret: z.string().min(32),
  })
  .refine(({ accessCode, secret }) => accessCode !== secret);
export type DemoAccess = z.output<typeof demoAccessSchema>;

/** Null when anything is missing or too short. Callers must then refuse. */
export function readDemoAccess(
  env: Record<string, string | undefined> = process.env,
): DemoAccess | null {
  if (!isDemoMode(env)) return null;
  const access = demoAccessSchema.safeParse({
    accessCode: env.DEMO_ACCESS_CODE,
    secret: env.DEMO_SESSION_SECRET,
  });
  return access.success ? access.data : null;
}
