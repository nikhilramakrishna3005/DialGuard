import { getDb } from "@/db/client";
import { isDemoMode } from "@/env";
import { authorize } from "@/server/authorize";
import { handle, json, readJson } from "@/server/http";
import { claimWrite } from "@/server/provision";
import { parseDialRequest, parseIdempotencyKey } from "@/server/requests";

/** Dialing is simulated: an allowed decision reserves an attempt only. */
export async function POST(request: Request) {
  return handle(request, async (actor) => {
    const key = parseIdempotencyKey(request.headers.get("idempotency-key"));
    const input = parseDialRequest(await readJson(request), isDemoMode());
    await claimWrite(getDb(), actor, key);
    return json(await authorize(getDb(), actor, input, key));
  });
}
