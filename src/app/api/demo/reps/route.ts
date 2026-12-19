import { connection } from "next/server";

import { getDb } from "@/db/client";
import { handleSession, json } from "@/server/http";
import { listDemoReps } from "@/server/workspace";

/** Who this visitor can act as. Picking a rep is not signing in. */
export async function GET(request: Request) {
  await connection();
  return handleSession(request, async ({ workspaceId }) =>
    json(await listDemoReps(getDb(), workspaceId)),
  );
}
