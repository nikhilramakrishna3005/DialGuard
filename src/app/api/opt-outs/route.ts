import { getDb } from "@/db/client";
import { handle, json, readJson } from "@/server/http";
import { recordOptOut } from "@/server/opt-out";
import { parseOptOut } from "@/server/requests";

export async function POST(request: Request) {
  return handle(request, async (actor) => {
    const input = parseOptOut(await readJson(request));
    const { created, ...optOut } = await recordOptOut(getDb(), actor, input);
    return json(optOut, created ? 201 : 200);
  });
}
