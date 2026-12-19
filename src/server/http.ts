import { z } from "zod";

import { getDb } from "@/db/client";
import { errorLabel } from "@/db/error-label";
import { DatabaseConfigError, isDemoMode } from "@/env";
import { ServiceError } from "./errors";
import { type Actor, resolveActor } from "./facts";

/**
 * DEMO ONLY, NOT AUTHENTICATION. Anyone can send any rep id in this header. It
 * stands in for a real session, which a production system would need. The
 * organization is looked up from the rep and is never taken from the client.
 * Outside demo mode every request is refused before the header is read.
 */
const DEMO_REP_HEADER = "x-demo-rep";

const HEADERS = {
  "Cache-Control": "no-store",
  "X-Demo-Identity": "not-authentication",
};

export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: HEADERS });

/** Refuses everything outside demo mode, runs the handler and maps errors. */
export async function handleDemo(
  run: () => Promise<Response>,
): Promise<Response> {
  try {
    if (!isDemoMode()) {
      throw new ServiceError(
        403,
        "demo_mode_required",
        "This API is available only in demo mode",
      );
    }
    return await run();
  } catch (error) {
    return errorResponse(error);
  }
}

/** The same, for requests made as a rep. */
export function handle(
  request: Request,
  run: (actor: Actor) => Promise<Response>,
): Promise<Response> {
  return handleDemo(async () => {
    const repId = z.uuid().toLowerCase().safeParse(request.headers.get(DEMO_REP_HEADER));
    if (!repId.success) {
      throw new ServiceError(
        400,
        "invalid_demo_rep",
        `The ${DEMO_REP_HEADER} header must be a rep id`,
      );
    }
    return run(await resolveActor(getDb(), repId.data));
  });
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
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
