import { getDb } from "@/db/client";
import { handle, json, readJson } from "@/server/http";
import { recordOptOut } from "@/server/opt-out";
import { claimWrite } from "@/server/provision";
import { parseOptOut } from "@/server/requests";

export async function POST(request: Request) {
  return handle(request, async (actor) => {
    const input = parseOptOut(await readJson(request));
    await claimWrite(getDb(), actor);
    const { created, ...optOut } = await recordOptOut(getDb(), actor, input);
    return json(optOut, created ? 201 : 200);
  });
}
