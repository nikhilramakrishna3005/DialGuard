import { connection } from "next/server";

import { getDb } from "@/db/client";
import { handle, json } from "@/server/http";
import { listContacts } from "@/server/workspace";

export async function GET(request: Request) {
  await connection();
  return handle(request, async (actor) =>
    json({ contacts: await listContacts(getDb(), actor) }),
  );
}
