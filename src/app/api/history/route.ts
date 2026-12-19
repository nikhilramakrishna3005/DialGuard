import { connection } from "next/server";

import { getDb } from "@/db/client";
import { listHistory } from "@/server/history";
import { handle, json } from "@/server/http";
import { parseHistoryQuery } from "@/server/requests";

export async function GET(request: Request) {
  await connection();
  return handle(request, async (actor) => {
    const query = parseHistoryQuery(new URL(request.url).searchParams);
    return json(await listHistory(getDb(), actor, query));
  });
}
