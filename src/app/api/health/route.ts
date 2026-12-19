import { sql } from "drizzle-orm";
import { connection } from "next/server";

import { getDb } from "@/db/client";
import { checkDatabase } from "@/db/health";
import { readDemoAccess } from "@/env";
import { readSession } from "@/server/session";

/** Public, but checks the database only for visitors with a session. */
export async function GET(request: Request) {
  // Run per request; never prerender this during the build.
  await connection();

  const access = readDemoAccess();
  const database =
    access && readSession(request, access)
      ? await checkDatabase(async () => getDb().execute(sql`select 1`))
      : "not_checked";
  const healthy = database === "ok" || database === "not_checked";

  return Response.json(
    { status: healthy ? "ok" : "unavailable", database },
    {
      status: healthy ? 200 : 503,
      headers: { "Cache-Control": "no-store", Vary: "Cookie" },
    },
  );
}
