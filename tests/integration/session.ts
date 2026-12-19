import { randomUUID } from "node:crypto";

import { getDb } from "@/db/client";
import { demoWorkspaces } from "@/db/schema";
import { AGENCY_A_ID, AGENCY_B_ID } from "@/db/seed";

import { createToken, sessionCookie } from "@/server/session";

const days = (count: number) => new Date(Date.now() + count * 86_400_000);
// Read once, so tests can turn the configuration off and still send a cookie.
const access = { accessCode: process.env.DEMO_ACCESS_CODE!, secret: process.env.DEMO_SESSION_SECRET! };

export const cookieFor = (workspaceId: string, expiresAt = days(1), signer = access) =>
  sessionCookie(createToken(signer, workspaceId, expiresAt), expiresAt).split(";")[0];

/** What a browser sends with a write from the demo's own pages. */
export const ORIGIN = { origin: "http://localhost", host: "localhost" };

/** A workspace that holds the two seeded agencies, and its session headers. */
export async function seededSession() {
  const id = randomUUID();
  await getDb().insert(demoWorkspaces).values({
    id, agencyAId: AGENCY_A_ID, agencyBId: AGENCY_B_ID, expiresAt: days(1),
  });
  return { ...ORIGIN, cookie: cookieFor(id) };
}
