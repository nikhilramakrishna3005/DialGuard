import { neonConfig, Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import ws from "ws";

import { readDatabaseUrl } from "@/env";
import { errorLabel } from "./error-label";
import * as schema from "./schema";

neonConfig.webSocketConstructor = ws;

/** WebSocket pool: required for interactive transactions and row locks. */
export function createDb(connectionString: string) {
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 5_000 });
  // Without a listener, an error on an idle connection crashes the process.
  pool.on("error", (error: unknown) => {
    console.error("Idle database connection error:", errorLabel(error));
  });
  return drizzle({ client: pool, schema, casing: "snake_case" });
}

export type Database = ReturnType<typeof createDb>;

// Kept on globalThis so hot reloads in development reuse one pool.
const globalForDb = globalThis as typeof globalThis & {
  dialguardDb?: Database;
};

/** Created on first use so builds do not need database credentials. */
export function getDb(): Database {
  return (globalForDb.dialguardDb ??= createDb(
    readDatabaseUrl("DATABASE_URL"),
  ));
}
