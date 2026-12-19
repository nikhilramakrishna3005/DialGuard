import { connection } from "next/server";

import { getDb } from "@/db/client";
import { handle, json } from "@/server/http";
import { parseId } from "@/server/requests";
import { contactActivity } from "@/server/workspace";

type Context = { params: Promise<{ id: string }> };

/** Past attempts and call requests for one prospect. */
export async function GET(request: Request, { params }: Context) {
  await connection();
  const { id } = await params;
  return handle(request, async (actor) =>
    json(await contactActivity(getDb(), actor, parseId(id))),
  );
}
