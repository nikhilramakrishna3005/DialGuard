import { z } from "zod";

import { getDb } from "@/db/client";
import { ServiceError } from "@/server/errors";
import { handleOpen, json, readJson } from "@/server/http";
import { openWorkspace } from "@/server/provision";
import { clientAddress, createLimiter } from "@/server/rate-limit";
import { parseSessionRequest } from "@/server/requests";
import { createToken, isAccessCode, readSession, sessionCookie, workspaceIdFor } from "@/server/session";

const MINUTES = 10;
const allowAttempt = createLimiter(10, MINUTES * 60_000);

/**
 * Exchanges the access code for a session cookie and a private workspace. The
 * Idempotency-Key makes a repeated request return the same workspace, and a
 * visitor who still has a session keeps theirs.
 */
export async function POST(request: Request) {
  return handleOpen(request, async (access) => {
    if (!allowAttempt(clientAddress(request))) {
      throw new ServiceError(429, "too_many_attempts", `Too many tries. Wait ${MINUTES} minutes, then try again`);
    }
    const key = z.uuid().toLowerCase().safeParse(request.headers.get("idempotency-key"));
    if (!key.success) {
      throw new ServiceError(400, "invalid_idempotency_key", "The Idempotency-Key header must be a UUID");
    }
    const { accessCode } = parseSessionRequest(await readJson(request));
    if (!isAccessCode(access, accessCode)) {
      throw new ServiceError(401, "invalid_access_code", "That code isn’t right");
    }
    const id = readSession(request, access)?.workspaceId ?? workspaceIdFor(access, key.data);
    const { expiresAt } = await openWorkspace(getDb(), id);
    const response = json({ expiresAt: expiresAt.toISOString() });
    response.headers.set("Set-Cookie", sessionCookie(createToken(access, id, expiresAt), expiresAt));
    return response;
  });
}
