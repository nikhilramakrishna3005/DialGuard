import { z } from "zod";

import { getDb } from "@/db/client";
import { errorLabel } from "@/db/error-label";
import { DatabaseConfigError, type DemoAccess, isDemoMode, readDemoAccess } from "@/env";
import { ServiceError, sessionRequired } from "./errors";
import { type Actor, resolveActor } from "./facts";
import { readSession, type Session } from "./session";

/**
 * NOT AUTHENTICATION. This header only picks which rep to act as. It is looked
 * up inside the workspace named by the signed session cookie, so a rep from
 * another visitor's workspace is never found.
 */
const DEMO_REP_HEADER = "x-demo-rep";

const HEADERS = {
  "Cache-Control": "no-store",
  Vary: "Cookie",
  "X-Demo-Identity": "not-authentication",
};

export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: HEADERS });

/**
 * Checks that the demo is on and fully configured, and that a write comes from
 * our own pages. Only the sign-in route uses this directly. Reads no database.
 */
export async function handleOpen(
  request: Request,
  run: (access: DemoAccess) => Promise<Response>,
): Promise<Response> {
  try {
    if (!isDemoMode()) {
      throw new ServiceError(
        403,
        "demo_mode_required",
        "This API is available only in demo mode",
      );
    }
    const access = readDemoAccess();
    if (!access) {
      throw new ServiceError(503, "demo_not_configured", "This demo isn’t set up yet");
    }
    if (request.method !== "GET") requireSameOrigin(request);
    return await run(access);
  } catch (error) {
    return errorResponse(error);
  }
}

/** The same, and requires a valid session. Every business route goes here. */
export const handleSession = (
  request: Request,
  run: (session: Session) => Promise<Response>,
) =>
  handleOpen(request, (access) => {
    const session = readSession(request, access);
    if (!session) throw sessionRequired();
    return run(session);
  });

/** The same, for requests made as one of the visitor's reps. */
export const handle = (
  request: Request,
  run: (actor: Actor & Session) => Promise<Response>,
) =>
  handleSession(request, async ({ workspaceId }) => {
    const repId = z.uuid().toLowerCase().safeParse(request.headers.get(DEMO_REP_HEADER));
    if (!repId.success) {
      throw new ServiceError(
        400,
        "invalid_demo_rep",
        `The ${DEMO_REP_HEADER} header must be a rep id`,
      );
    }
    const actor = await resolveActor(getDb(), workspaceId, repId.data);
    return run({ ...actor, workspaceId });
  });

/**
 * Stops other sites from sending writes with a visitor's cookie. Browsers add
 * Origin to every write, so a request without it is refused too.
 */
function requireSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host || !URL.canParse(origin) || new URL(origin).host !== host) {
    throw new ServiceError(403, "cross_origin", "This request must come from the demo itself");
  }
}

const MAX_BODY = 10_000;

export async function readJson(request: Request): Promise<unknown> {
  const tooLarge = () => new ServiceError(413, "body_too_large", "The body is too large");
  if (Number(request.headers.get("content-length")) > MAX_BODY) throw tooLarge();
  // Reading fails when the browser cancels, as it does with outdated previews.
  const text = await request.text().catch(() => "");
  if (text.length > MAX_BODY) throw tooLarge();
  try {
    return JSON.parse(text);
  } catch {
    throw new ServiceError(400, "invalid_json", "The body is not valid JSON");
  }
}

function errorResponse(error: unknown): Response {
  if (error instanceof ServiceError) {
    const { status, code, message, retryable, issues } = error;
    const response = json({ error: { code, message, retryable, issues } }, status);
    if (retryable) response.headers.set("Retry-After", "1");
    return response;
  }
  // Only the label is logged, because driver messages can contain host names.
  console.error("Request failed:", errorLabel(error));
  // The pool has no error code for "every connection is busy".
  const busy =
    error instanceof Error &&
    error.message === "timeout exceeded when trying to connect";
  const unavailable = busy || error instanceof DatabaseConfigError;
  return json(
    {
      error: {
        code: unavailable ? "unavailable" : "internal_error",
        message: "The request could not be completed",
        retryable: busy,
      },
    },
    unavailable ? 503 : 500,
  );
}
