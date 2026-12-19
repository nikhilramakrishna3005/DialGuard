import { connection } from "next/server";

import { getDb } from "@/db/client";
import { listDecisions } from "@/server/decisions";
import { handle, json } from "@/server/http";
import { parseDecisionsQuery } from "@/server/requests";

export async function GET(request: Request) {
  // Run per request; never prerender this during the build.
  await connection();

  return handle(request, async (actor) => {
    const query = parseDecisionsQuery(new URL(request.url).searchParams);
    return json({ decisions: await listDecisions(getDb(), actor, query) });
  });
}
