import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DialWorkspace } from "@/components/dial-workspace";
import { SessionProvider, useSessionState } from "@/ui/session";

// The network is replaced here only to create failures and delays that a real
// server can't be asked for. Real outcomes are covered by tests/e2e.

const REP = { id: "rep-1", name: "Ana", licensesKnown: true, licenses: [] };
const CONTACT = {
  id: "contact-1", name: "Test Person", state: "TX", optOuts: [],
  phones: [{ id: "phone-1", e164: "+15125550100", tzCandidates: ["America/Chicago"] }],
};
const answer = (outcome: string) => ({
  outcome, message: "Do not dial: test reason.", nextCheckAt: null, evidence: [], problems: [],
  effectiveAt: "2026-12-16T16:00:00.000Z", simulatedTime: false,
});

type Reply = () => Promise<Response>;
const ok = (body: unknown): Reply => async () => Response.json(body);
const failure = (status: number, code: string, retryable: boolean): Reply => async () =>
  Response.json({ error: { code, message: `Failed: ${code}.`, retryable } }, { status });
const offline: Reply = () => Promise.reject(new TypeError("offline"));

function serve(replies: { preview?: Reply[]; authorize?: Reply[] }) {
  const keys: (string | null)[] = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    if (url.endsWith("demo/reps")) return ok({ reps: [REP] })();
    if (url.endsWith("/contacts")) return ok({ contacts: [CONTACT] })();
    if (url.includes("/contacts/")) return ok({ attempts: [], callRequests: [] })();
    if (url.endsWith("dial/preview")) return (replies.preview?.shift() ?? ok(answer("allowed")))();
    if (url.endsWith("dial/authorize")) {
      keys.push(new Headers(init.headers).get("Idempotency-Key"));
      return replies.authorize!.shift()!();
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  return keys;
}

const Ready = () => (useSessionState().status === "ready" ? <DialWorkspace /> : null);
const open = () => render(<SessionProvider><Ready /></SessionProvider>);
const button = (name: string) => screen.findByRole("button", { name });

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

const saved = { ...answer("allowed"), decisionId: "d", opSeq: 1, attemptId: "a", processedAt: "2026-12-16T16:00:00.000Z", replayed: false };

describe("Dial screen", () => {
  it("shows no result while checking", async () => {
    serve({ preview: [() => new Promise(() => {})] });
    open();
    expect(await screen.findByText("Checking…")).toBeTruthy();
    expect(screen.queryByText("Checks passed")).toBeNull();
    expect(screen.queryByRole("button", { name: "Simulate call" })).toBeNull();
  });

  it("never shows a pass when the check fails, and recovers on retry", async () => {
    serve({ preview: [offline] });
    open();
    expect(await screen.findByText("We couldn’t check this call")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Simulate call" })).toBeNull();
    await userEvent.click(await button("Try again"));
    expect(await screen.findByText("Checks passed")).toBeTruthy();
  });

  it("repeats an unanswered authorization with the same key, then starts a new one", async () => {
    const keys = serve({ authorize: [offline, failure(500, "internal", false), ok(saved), ok(saved)] });
    open();
    await userEvent.click(await button("Simulate call"));
    await userEvent.click(await button("Try again"));
    await userEvent.click(await button("Try again"));
    expect(await screen.findByText(/Saved to history/)).toBeTruthy();
    expect(keys[0]).toBeTruthy();
    expect(new Set(keys).size).toBe(1);

    await userEvent.click(await button("Check again"));
    await userEvent.click(await button("Simulate call"));
    await screen.findByText(/Saved to history/);
    expect(keys[3]).not.toBe(keys[0]);
  });

  it("reopens an unanswered call after a reload, and repeats it exactly", async () => {
    const bodies: unknown[] = [];
    const keys = serve({ authorize: [offline, ok({ ...saved, replayed: true })] });
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      if (url.endsWith("dial/authorize")) bodies.push(init.body);
      return real(url, init);
    });
    open();
    await userEvent.click(await button("Simulate call"));
    await screen.findByText("We didn’t get an answer");
    cleanup(); // The page goes away, with everything it held in memory.

    open();
    expect(await screen.findByText(/its result never reached this page/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Simulate call" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Back to preview" })).toBeNull();
    await userEvent.click(await button("Try again"));
    expect(await screen.findByText(/nothing was saved twice/)).toBeTruthy();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(bodies[1]).toBe(bodies[0]);
    expect(sessionStorage.getItem("dialguard.pending")).toBe("{}");
  });

  it("stores the key before sending, so a reload during the request is safe", async () => {
    const keys = serve({ authorize: [() => new Promise(() => {}), ok(saved)] });
    open();
    await userEvent.click(await button("Simulate call"));
    cleanup();
    open();
    await userEvent.click(await button("Try again"));
    await screen.findByText(/Saved to history/);
    expect(keys[1]).toBe(keys[0]);
  });

  it("keeps the key when a retry is refused without learning the first outcome", async () => {
    const keys = serve({ authorize: [offline, failure(409, "lock_timeout", true), failure(429, "workspace_full", false), ok(saved)] });
    open();
    await userEvent.click(await button("Simulate call"));
    for (let i = 0; i < 3; i++) await userEvent.click(await button("Try again"));
    await screen.findByText(/Saved to history/);
    expect(keys).toHaveLength(4);
    expect(new Set(keys).size).toBe(1);
  });

  it("ignores stored calls from another workspace", async () => {
    sessionStorage.setItem("dialguard.pending", JSON.stringify({
      old: { key: "k", repId: "other-rep", input: { contactId: "other", phoneNumberId: "x", subject: "final_expense" }, when: { mode: "now" } },
    }));
    serve({});
    open();
    expect(await screen.findByText("Checks passed")).toBeTruthy();
  });

  it("uses a new key after a definite refusal", async () => {
    const keys = serve({ authorize: [failure(422, "idempotency_key_reuse", false), ok(saved)] });
    open();
    await userEvent.click(await button("Simulate call"));
    expect(await screen.findByText(/idempotency_key_reuse/)).toBeTruthy();
    await userEvent.click(await button("Try again"));
    await screen.findByText(/Saved to history/);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it("shows the authoritative answer when it differs from the preview", async () => {
    serve({ authorize: [ok({ ...saved, outcome: "blocked", attemptId: null })] });
    open();
    await userEvent.click(await button("Simulate call"));
    expect(await screen.findByText("Don’t call")).toBeTruthy();
    expect(screen.getByText(/No attempt was used/)).toBeTruthy();
    expect(screen.queryByText("Checks passed")).toBeNull();
  });
});
