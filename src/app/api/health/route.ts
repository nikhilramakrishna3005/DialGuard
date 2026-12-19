import { sql } from "drizzle-orm";
import { connection } from "next/server";

import { getDb } from "@/db/client";
import { checkDatabase } from "@/db/health";

export async function GET() {
  // Run per request; never prerender this during the build.
  await connection();

  const database = await checkDatabase(async () =>
    getDb().execute(sql`select 1`),
  );
  const healthy = database === "ok";

  return Response.json(
    { status: healthy ? "ok" : "unavailable", database },
    {
      status: healthy ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
