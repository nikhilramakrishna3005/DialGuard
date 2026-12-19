import { getDb } from "@/db/client";
import { isDemoMode } from "@/env";
import { handle, json, readJson } from "@/server/http";
import { preview } from "@/server/preview";
import { parseDialRequest } from "@/server/requests";

/** Not authoritative: writes nothing and reserves nothing. */
export async function POST(request: Request) {
  return handle(request, async (actor) => {
    const input = parseDialRequest(await readJson(request), isDemoMode());
    return json(await preview(getDb(), actor, input));
  });
}
