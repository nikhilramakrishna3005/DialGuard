import { connection } from "next/server";

import { getDb } from "@/db/client";
import { handleDemo, json } from "@/server/http";
import { listDemoReps } from "@/server/workspace";

/** Who a demo visitor can act as. This replaces signing in; it is not auth. */
export async function GET() {
  await connection();
  return handleDemo(async () => json({ reps: await listDemoReps(getDb()) }));
}
