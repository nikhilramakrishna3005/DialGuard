import type { Subject } from "@/engine";
import type { authorize } from "@/server/authorize";
import type { decisionSnapshots, listHistory } from "@/server/history";
import type { recordOptOut } from "@/server/opt-out";
import type { preview } from "@/server/preview";
import type {
  ContactActivity,
  ContactSummary,
  DemoRep,
} from "@/server/workspace";

// Every screen gets its data here, from the real API. Only types are shared
// with the server.

export type Preview = Awaited<ReturnType<typeof preview>>;
export type Decision = Awaited<ReturnType<typeof authorize>>;
export type History = Awaited<ReturnType<typeof listHistory>>;
export type Snapshots = Awaited<ReturnType<typeof decisionSnapshots>>;
type OptOut = Omit<Awaited<ReturnType<typeof recordOptOut>>, "created">;

export type DialInput = {
  contactId: string;
  phoneNumberId: string;
  subject: Subject;
  /** Leave out to use the server's time. */
  effectiveAt?: string;
};

export class ApiError extends Error {
  override name = "ApiError";
  constructor(
    readonly code: string,
    message: string,
    /** The request may have worked, or can work later. Safe to send again. */
    readonly retryable: boolean,
    /** The HTTP status, or 0 when no reply arrived. */
    readonly status = 0,
  ) {
    super(message);
  }
}

async function request<T>(
  path: string,
  init: { repId?: string; body?: unknown; key?: string; signal?: AbortSignal } = {},
): Promise<T> {
  let response: Response;
  let body: unknown;
  try {
    response = await fetch(`/api/${path}`, {
      method: init.body === undefined ? "GET" : "POST",
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      headers: {
        ...(init.repId && { "x-demo-rep": init.repId }),
        ...(init.key && { "Idempotency-Key": init.key }),
      },
      signal: init.signal,
    });
    body = await response.json();
  } catch {
    throw new ApiError("network", "We couldn’t reach DialGuard.", true);
  }
  if (response.ok) return body as T;
  const error = (body as { error?: Partial<ApiError> }).error;
  // The session ended. Nothing on this screen can work without a new one.
  if (error?.code === "session_required" && window.location.pathname !== "/enter") {
    // A full load on purpose, so no data from the old session is kept.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/enter");
  }
  throw new ApiError(
    error?.code ?? "unknown",
    error?.message ?? "Something went wrong.",
    error?.retryable === true || response.status >= 500,
    response.status,
  );
}

// Every seeded license and subject is for life insurance.
const dialBody = (input: DialInput) => ({
  ...input,
  callType: "commercial_solicitation",
  productLine: "life",
});

export const api = {
  /** Exchanges the access code for a session. Reuse the key to repeat safely. */
  enter: (accessCode: string, key: string) =>
    request<{ expiresAt: string }>("session", { body: { accessCode }, key }),
  reps: (signal?: AbortSignal) =>
    request<{ reps: DemoRep[] }>("demo/reps", { signal }),
  contacts: (repId: string, signal?: AbortSignal) =>
    request<{ contacts: ContactSummary[] }>("contacts", { repId, signal }),
  activity: (repId: string, contactId: string, signal?: AbortSignal) =>
    request<ContactActivity>(`contacts/${contactId}`, { repId, signal }),
  preview: (repId: string, input: DialInput, signal?: AbortSignal) =>
    request<Preview>("dial/preview", { repId, body: dialBody(input), signal }),
  /** Saves a decision. Reuse the key to repeat the same request safely. */
  authorize: (repId: string, input: DialInput, key: string) =>
    request<Decision>("dial/authorize", { repId, body: dialBody(input), key }),
  optOut: (
    repId: string,
    target: { contactId: string; phoneNumberId?: string },
  ) =>
    request<OptOut>("opt-outs", {
      repId,
      body: {
        ...target,
        scope: target.phoneNumberId ? "number" : "contact",
        source: "asked_on_call",
      },
    }),
  history: (repId: string, query: URLSearchParams, signal?: AbortSignal) =>
    request<History>(`history?${query}`, { repId, signal }),
  snapshots: (repId: string, decisionId: string, signal?: AbortSignal) =>
    request<Snapshots>(`decisions/${decisionId}`, { repId, signal }),
};

export type { ContactActivity, ContactSummary, DemoRep };
