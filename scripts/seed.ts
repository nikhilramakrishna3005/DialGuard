import { config } from "dotenv";
import { getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";

import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import { seedDemo } from "@/db/seed";

// Seeds the database in DATABASE_URL (the development branch).
config({ path: ".env.local", quiet: true });

async function main() {
  const db = getDb();
  try {
    await seedDemo(db);
    const counts: Record<string, number> = {};
    for (const table of Object.values(schema)) {
      if (is(table, PgTable)) {
        counts[getTableName(table)] = await db.$count(table);
      }
    }
    console.table(counts);
  } finally {
    await db.$client.end();
  }
}

main().catch((error: unknown) => {
  // Drizzle errors include the query; the cause has the database's reason.
  const cause = error instanceof Error ? (error.cause ?? error) : error;
  console.error("Seed failed:", cause instanceof Error ? cause.message : cause);
  process.exitCode = 1;
});
