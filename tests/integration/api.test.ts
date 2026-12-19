import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as authorizeRoute } from "@/app/api/dial/authorize/route";
import { POST as previewRoute } from "@/app/api/dial/preview/route";
import { GET as decisionsRoute } from "@/app/api/decisions/route";
import { POST as optOutsRoute } from "@/app/api/opt-outs/route";
import { getDb } from "@/db/client";
import { callRequests, contacts } from "@/db/schema";
import { AGENCY_A_ID, AGENCY_B_ID, seedId } from "@/db/seed";
import { countRows, rolledBack, expectRejected, useTemporaryDatabase } from "./helpers";
import { seededSession } from "./session";

// connection() only works inside a Next.js request.
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let drop: () => Promise<void>;
let session: Record<string, string>;
beforeAll(async () => {
  drop = await useTemporaryDatabase();
  session = await seededSession();
});
afterAll(() => drop?.());
beforeEach(() => void vi.stubEnv("DEMO_MODE", "true"));
afterEach(() => void vi.unstubAllEnvs());

const ANA = seedId(AGENCY_A_ID, "rep", "ana");
const ELI = seedId(AGENCY_B_ID, "rep", "eli");
const contact = (key: string, orgId = AGENCY_A_ID) => seedId(orgId, "contact", key);
const phone = (key: string, index = 0, orgId = AGENCY_A_ID) => seedId(orgId, "phone", key, `${index}`);

const dialBody = (key = "txCold", patch: object = {}) => ({
  contactId: contact(key),
  phoneNumberId: phone(key),
  subject: "final_expense",
  callType: "commercial_solicitation",
  productLine: "life",
  effectiveAt: "2026-12-16T10:00:00-06:00",
  ...patch,
});

type Route = (request: Request) => Promise<Response>;
async function call(route: Route, body: unknown, headers: Record<string, string> = {}, rep: string | null = ANA) {
  const response = await route(
    new Request("http://localhost/api", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { ...session, ...(rep ? { "x-demo-rep": rep } : {}), ...headers },
    }),
  );
  return { status: response.status, headers: response.headers, body: await response.json() };
}
const authorizeCall = (body: unknown, key: string = randomUUID(), rep: string | null = ANA) =>
  call(authorizeRoute, body, { "idempotency-key": key }, rep);
async function decisionsFor(query: string, rep: string | null = ANA) {
  const response = await decisionsRoute(
    new Request(`http://localhost/api/decisions?${query}`, { headers: { ...session, ...(rep ? { "x-demo-rep": rep } : {}) } }),
  );
  return { status: response.status, body: await response.json() };
}

describe("POST /api/dial/authorize", () => {
  it("returns the documented fields, and the same decision on a retry", async () => {
    const key = randomUUID();
    const first = await authorizeCall(dialBody(), key);
    expect(first.status).toBe(200);
    expect(Object.keys(first.body).sort()).toEqual([
      "attemptId", "decisionId", "effectiveAt", "evidence", "message", "nextCheckAt",
      "opSeq", "outcome", "problems", "processedAt", "replayed", "simulatedTime",
    ]);
    expect(first.body).toMatchObject({ outcome: "allowed", replayed: false });
    expect(first.headers.get("x-demo-identity")).toBe("not-authentication");
    expect(first.headers.get("cache-control")).toBe("no-store");

    const retry = await authorizeCall(dialBody(), key);
    expect(retry).toMatchObject({ status: 200, body: { ...first.body, replayed: true } });
    const reuse = await authorizeCall(dialBody("txCold", { productLine: "health" }), key);
    expect(reuse).toMatchObject({ status: 422, body: { error: { code: "idempotency_key_reuse" } } });
  });

  it("returns a retryable 409 while the contact is locked", async () => {
    await rolledBack(async (holder) => {
      await holder.select().from(contacts).where(eq(contacts.id, contact("okCold"))).for("update");
      const result = await authorizeCall(dialBody("okCold"));
      expect(result).toMatchObject({ status: 409, body: { error: { code: "lock_timeout", retryable: true } } });
      expect(result.headers.get("retry-after")).toBe("1");
    });
  });

  it("requires an Idempotency-Key", async () => {
    expect(await call(authorizeRoute, dialBody())).toMatchObject({ status: 400, body: { error: { code: "invalid_idempotency_key" } } });
  });
});

describe("POST /api/dial/preview", () => {
  it("is marked as not authoritative and writes nothing", async () => {
    const before = await countRows(getDb());
    const result = await call(previewRoute, dialBody("flCold", { effectiveAt: "2026-12-16T20:30:00-05:00" }));
    expect(result).toMatchObject({ status: 200, body: { authoritative: false, outcome: "blocked", nextCheckAt: "2026-12-17T13:00:00.000Z" } });
    expect(await countRows(getDb())).toEqual(before);
  });
});

describe("POST /api/opt-outs", () => {
  it("returns 201, then 200 with the same record, and blocks the next call", async () => {
    const body = { contactId: contact("txCalledTwice"), scope: "contact", source: "asked_on_call" };
    const first = await call(optOutsRoute, body);
    expect(first.status).toBe(201);
    expect(Object.keys(first.body).sort()).toEqual(["opSeq", "optOutId", "processedAt"]);
    expect(await call(optOutsRoute, body)).toMatchObject({ status: 200, body: first.body });
    const dialed = await authorizeCall(dialBody("txCalledTwice"));
    expect(dialed.body.outcome).toBe("blocked");
    expect(dialed.body.opSeq).toBeGreaterThan(first.body.opSeq);
  });
});

describe("GET /api/decisions", () => {
  it("lists decisions without snapshots", async () => {
    await authorizeCall(dialBody("flFrequent", { effectiveAt: "2026-12-16T10:00:00-05:00" }));
    const { status, body } = await decisionsFor(`contactId=${contact("flFrequent")}&limit=1`);
    expect(status).toBe(200);
    expect(body.decisions).toMatchObject([{ outcome: "blocked", repId: ANA, engineVersion: "0.3.0", simulatedTime: true }]);
    expect(body.decisions[0]).not.toHaveProperty("inputSnapshot");
  });

  it("returns 400 for an invalid query", async () => {
    expect((await decisionsFor("limit=5")).status).toBe(400);
  });
});

describe("every endpoint", () => {
  const source = "asked_on_call";
  const endpoints: [string, (contactKey: string, rep: string | null) => Promise<{ status: number; body: unknown }>][] = [
    ["authorize", (key, rep) => authorizeCall(dialBody(key), undefined, rep)],
    ["preview", (key, rep) => call(previewRoute, dialBody(key), {}, rep)],
    ["opt-outs", (key, rep) => call(optOutsRoute, { contactId: contact(key), scope: "contact", source }, {}, rep)],
    ["decisions", (key, rep) => decisionsFor(`contactId=${contact(key)}`, rep)],
  ];

  it.each(endpoints)("%s checks the demo rep and keeps tenants apart", async (_name, send) => {
    const before = await countRows(getDb());
    const missing = await send("okCustomer", null);
    expect(missing).toMatchObject({ status: 400, body: { error: { code: "invalid_demo_rep" } } });
    expect((await send("okCustomer", "ana")).status).toBe(400);
    expect((await send("okCustomer", randomUUID())).status).toBe(404);
    // Agency B's rep, Agency A's contact: the same answer as for no contact.
    const foreign = await send("okCustomer", ELI);
    expect(foreign).toMatchObject({ status: 404, body: { error: { code: "not_found" } } });
    expect(await send("nobody", ANA)).toMatchObject({ status: 404, body: foreign.body as object });
    expect(await countRows(getDb())).toEqual(before);
  });

  it.each<[string, unknown, string]>([
    ["free-text subject", dialBody("txCold", { subject: "final expense" }), "invalid_request"],
    ["client-supplied organization", dialBody("txCold", { orgId: AGENCY_B_ID }), "invalid_request"],
    ["malformed JSON", "{", "invalid_json"],
    ["empty body", "", "invalid_json"],
  ])("dial routes reject %s", async (_name, body, code) => {
    const before = await countRows(getDb());
    expect(await authorizeCall(body)).toMatchObject({ status: 400, body: { error: { code, retryable: false } } });
    expect(await call(previewRoute, body)).toMatchObject({ status: 400, body: { error: { code } } });
    expect(await countRows(getDb())).toEqual(before);
  });

  it("opt-outs reject malformed input", async () => {
    expect((await call(optOutsRoute, { contactId: contact("txCold"), scope: "number", source })).status).toBe(400);
    expect((await call(optOutsRoute, "[")).status).toBe(400);
  });

  // "ana" is a real seeded rep, so only demo mode decides.
  it.each(endpoints)("%s is refused outside demo mode, before anything is read", async (_name, send) => {
    const before = await countRows(getDb());
    const select = vi.spyOn(getDb(), "select");
    const transaction = vi.spyOn(getDb(), "transaction");
    for (const value of [undefined, "", "false", "TRUE", "1"]) {
      vi.stubEnv("DEMO_MODE", value);
      // A valid rep, an unknown rep and no rep all get the same answer.
      for (const rep of [ANA, randomUUID(), null]) {
        expect(await send("txCold", rep)).toEqual(
          expect.objectContaining({
            status: 403,
            body: { error: { code: "demo_mode_required", message: "This API is available only in demo mode", retryable: false } },
          }),
        );
      }
    }
    expect(select).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
    select.mockRestore();
    transaction.mockRestore();
    expect(await countRows(getDb())).toEqual(before);
  });

  it("uses the server's time when effectiveAt is omitted", async () => {
    const now = await call(previewRoute, dialBody("txCold", { effectiveAt: undefined }));
    expect(now).toMatchObject({ status: 200, body: { simulatedTime: false } });
    expect(Math.abs(Date.parse(now.body.effectiveAt) - Date.now())).toBeLessThan(60_000);
  });

  it("hides the details of unexpected errors", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = vi.spyOn(getDb(), "transaction").mockRejectedValue(new Error("secret-host refused"));
    const result = await authorizeCall(dialBody());
    broken.mockRestore();
    expect(result).toMatchObject({ status: 500, body: { error: { code: "internal_error" } } });
    expect(JSON.stringify(result.body) + log.mock.calls.flat().join(" ")).not.toContain("secret-host");
    log.mockRestore();
  });
});

describe("call request records", () => {
  const isSeeded = and(eq(callRequests.contactId, contact("flRequestedOnDnc")));

  it("are append-only and stay within one tenant and contact", () =>
    rolledBack(async (tx) => {
      const guard = { code: "23000" };
      await expectRejected(tx, (t) => t.update(callRequests).set({ source: "x" }).where(isSeeded), guard);
      await expectRejected(tx, (t) => t.delete(callRequests).where(isSeeded), guard);
      const row = { orgId: AGENCY_A_ID, contactId: contact("txCold"), requestedAt: new Date(), source: "web_form" };
      const foreignKey = (constraint: string) => ({ code: "23503", constraint });
      await expectRejected(tx, (t) => t.insert(callRequests).values({ ...row, orgId: AGENCY_B_ID }), foreignKey("call_requests_contact_fk"));
      await expectRejected(tx, (t) => t.insert(callRequests).values({ ...row, phoneNumberId: phone("okCold") }), foreignKey("call_requests_contact_number_fk"));
      await expectRejected(tx, (t) => t.insert(callRequests).values({ ...row, source: " " }), { code: "23514", constraint: "call_requests_source_check" });
    }));
});
