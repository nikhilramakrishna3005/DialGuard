import { randomUUID } from "node:crypto";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as contactRoute } from "@/app/api/contacts/[id]/route";
import { GET as contactsRoute } from "@/app/api/contacts/route";
import { GET as decisionRoute } from "@/app/api/decisions/[id]/route";
import { GET as repsRoute } from "@/app/api/demo/reps/route";
import { POST as authorizeRoute } from "@/app/api/dial/authorize/route";
import { GET as historyRoute } from "@/app/api/history/route";
import { getDb } from "@/db/client";
import { AGENCY_A_ID, AGENCY_B_ID, seedId } from "@/db/seed";
import { countRows, useTemporaryDatabase } from "./helpers";
import { seededSession } from "./session";

// connection() only works inside a Next.js request.
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const ANA = seedId(AGENCY_A_ID, "rep", "ana");
const BEN = seedId(AGENCY_A_ID, "rep", "ben");
const ELI = seedId(AGENCY_B_ID, "rep", "eli");
const contact = (key: string) => seedId(AGENCY_A_ID, "contact", key);

async function authorize(key: string, rep = ANA, at = "2026-12-16T10:00:00-06:00") {
  const response = await authorizeRoute(
    new Request("http://localhost/api", {
      method: "POST",
      headers: { ...session, "x-demo-rep": rep, "idempotency-key": randomUUID() },
      body: JSON.stringify({
        contactId: contact(key),
        phoneNumberId: seedId(AGENCY_A_ID, "phone", key, "0"),
        subject: "final_expense",
        callType: "commercial_solicitation",
        productLine: "life",
        effectiveAt: at,
      }),
    }),
  );
  expect(response.status).toBe(200);
  return response.json();
}

const request = (query = "", rep: string | null = ANA) =>
  new Request(`http://localhost/api?${query}`, { headers: { ...session, ...(rep ? { "x-demo-rep": rep } : {}) } });
const read = async (response: Promise<Response>) => {
  const { status, body } = await response.then(async (r) => ({ status: r.status, body: await r.json() }));
  return { status, body };
};
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const history = (query = "", rep: string | null = ANA) => read(historyRoute(request(query, rep)));

let drop: () => Promise<void>;
let session: Record<string, string>;
let saved: { decisionId: string; outcome: string; attemptId: string | null; replayed: boolean }[];
beforeAll(async () => {
  drop = await useTemporaryDatabase();
  vi.stubEnv("DEMO_MODE", "true");
  session = await seededSession();
  saved = [
    await authorize("txCold"),
    await authorize("txOptedOut", BEN),
    await authorize("flDncUnknown"),
  ];
});
afterAll(() => drop?.());
beforeEach(() => void vi.stubEnv("DEMO_MODE", "true"));
afterEach(() => void vi.unstubAllEnvs());

const everyRoute = (rep: string | null, contactId = contact("txCold"), decisionId = saved[0].decisionId) => ({
  reps: () => read(repsRoute(request("", rep))),
  contacts: () => read(contactsRoute(request("", rep))),
  contact: () => read(contactRoute(request("", rep), params(contactId))),
  history: () => history("", rep),
  decision: () => read(decisionRoute(request("", rep), params(decisionId))),
});

describe("read endpoints", () => {
  it("refuse everything when demo mode is off", async () => {
    vi.stubEnv("DEMO_MODE", "false");
    for (const [name, get] of Object.entries(everyRoute(ANA))) {
      expect(await get(), name).toMatchObject({ status: 403, body: { error: { code: "demo_mode_required" } } });
    }
  });

  it("write nothing", async () => {
    const before = await countRows(getDb());
    for (const [name, get] of Object.entries(everyRoute(ANA))) expect((await get()).status, name).toBe(200);
    expect(await countRows(getDb())).toEqual(before);
  });

  it("show another organization none of these records", async () => {
    const eli = everyRoute(ELI);
    expect((await eli.history()).body.decisions).toEqual([]);
    const theirs = (await eli.contacts()).body.contacts.map((c: { id: string }) => c.id);
    const ours = (await everyRoute(ANA).contacts()).body.contacts.map((c: { id: string }) => c.id);
    expect(ours.length).toBeGreaterThan(0);
    expect(theirs.filter((id: string) => ours.includes(id))).toEqual([]);
    expect((await eli.contact()).status).toBe(404);
    expect((await eli.decision()).status).toBe(404);
  });

  it("need a known rep", async () => {
    const unknown = everyRoute(null);
    for (const name of ["contacts", "contact", "history", "decision"] as const) {
      expect((await unknown[name]()).status, name).toBeGreaterThanOrEqual(400);
    }
  });
});

describe("GET /api/history", () => {
  it("lists what was really saved, newest first, with who, what and which versions", async () => {
    const { body } = await history();
    expect(body.decisions.map((d: { decisionId: string }) => d.decisionId)).toEqual(saved.map((d) => d.decisionId).reverse());
    // `replayed` describes one authorize response, so history doesn't have it.
    const { replayed, ...stored } = saved[0];
    expect(replayed).toBe(false);
    expect(body.decisions[2]).toMatchObject({
      ...stored, rep: "Ana", contact: { name: "Peggy Arnault", state: "TX" },
      subject: "final_expense", engineVersion: "0.3.0", attemptStatus: "reserved", simulatedTime: true,
    });
    expect(body.decisions[2].policies).toHaveLength(3);
    expect(body.decisions[1]).toMatchObject({ outcome: "blocked", attemptId: null, attemptStatus: null });
  });

  it("filters by outcome, rep and name, and treats % literally", async () => {
    const names = async (query: string) => (await history(query)).body.decisions.map((d: { contact: { name: string } }) => d.contact.name);
    expect(await names("outcome=review_required")).toEqual(["Gloria Santangelo"]);
    expect(await names(`repId=${BEN}`)).toEqual(["Nadine Rowley"]);
    expect(await names("search=PEGGY")).toEqual(["Peggy Arnault"]);
    expect(await names("search=%25")).toEqual([]);
    expect((await history("outcome=maybe")).status).toBe(400);
  });

  it("pages without gaps or repeats", async () => {
    const seen: string[] = [];
    let query = "limit=1";
    for (let more = true; more; ) {
      const { body } = await history(query);
      seen.push(...body.decisions.map((d: { decisionId: string }) => d.decisionId));
      more = body.hasMore;
      query = `limit=1&before=${seen.at(-1)}`;
    }
    expect(seen).toEqual(saved.map((d) => d.decisionId).reverse());
  });
});

it("returns the stored snapshots for one decision", async () => {
  const { body } = await everyRoute(ANA).decision();
  expect(body.inputSnapshot.facts.request.subject).toBe("final_expense");
  expect(body.policySnapshot.sets).toHaveLength(3);
});
