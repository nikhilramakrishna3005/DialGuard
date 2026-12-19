import { connection } from "next/server";

import { getDb } from "@/db/client";
import { decisionSnapshots } from "@/server/history";
import { handle, json } from "@/server/http";
import { parseId } from "@/server/requests";

type Context = { params: Promise<{ id: string }> };

/** The stored input and policy snapshots of one decision. */
export async function GET(request: Request, { params }: Context) {
  await connection();
  const { id } = await params;
  return handle(request, async (actor) =>
    json(await decisionSnapshots(getDb(), actor, parseId(id))),
  );
}
