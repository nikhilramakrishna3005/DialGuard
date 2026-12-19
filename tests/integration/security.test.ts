import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";

import { eq, inArray, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as contactRoute } from "@/app/api/contacts/[id]/route";
import { GET as contactsRoute } from "@/app/api/contacts/route";
import { GET as decisionRoute } from "@/app/api/decisions/[id]/route";
import { GET as decisionsRoute } from "@/app/api/decisions/route";
import { GET as repsRoute } from "@/app/api/demo/reps/route";
import { POST as authorizeRoute } from "@/app/api/dial/authorize/route";
import { POST as previewRoute } from "@/app/api/dial/preview/route";
import { GET as healthRoute } from "@/app/api/health/route";
import { GET as historyRoute } from "@/app/api/history/route";
import { POST as optOutsRoute } from "@/app/api/opt-outs/route";
import { POST as sessionRoute } from "@/app/api/session/route";
import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import { seedId } from "@/db/seed";
import { claimWrite, LIMITS, openWorkspace } from "@/server/provision";
import { SESSION_COOKIE } from "@/server/session";
import { proxy } from "@/proxy";
import { countRows, useTemporaryDatabase } from "./helpers";
import { cookieFor, ORIGIN } from "./session";

// connection() only works inside a Next.js request.
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  connection: async () => {},
}));
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const CODE = process.env.DEMO_ACCESS_CODE!;
const SECRET = process.env.DEMO_SESSION_SECRET!;

type Headers = Record<string, string>;
type Visitor = { id: string; a: string; b: string; cookie: string };
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const inOrg = (org: string, kind: string, key: string, ...rest: string[]) => seedId(org, kind, key, ...rest);

async function read(response: Promise<Response>) {
  const result = await response;
  return { status: result.status, headers: result.headers, body: await result.json() };
}
const get = (path: string, headers: Headers = {}) => new Request(`http://localhost/api/${path}`, { headers });
const post = (body: unknown, headers: Headers = {}) =>
  new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body), headers: { ...ORIGIN, ...headers } });

let nextClient = 0;
/** Each sign-in comes from its own address, so the attempt limit stays out of the way. */
const enter = (accessCode: string, key: string = randomUUID(), headers: Headers = {}) =>
  read(sessionRoute(post({ accessCode }, { "idempotency-key": key, "x-forwarded-for": `198.51.100.${++nextClient}`, ...headers })));

async function newVisitor(): Promise<Visitor> {
  const { status, headers } = await enter(CODE);
  expect(status).toBe(200);
  const cookie = headers.get("set-cookie")!.split(";")[0];
  const id = cookie.slice(SESSION_COOKIE.length + 1).split(".")[0];
  return { id, a: seedId(id, "agency-a"), b: seedId(id, "agency-b"), cookie };
}

const as = (visitor: Visitor, rep = "ana", org = visitor.a): Headers => ({
  cookie: visitor.cookie,
  "x-demo-rep": inOrg(org, "rep", rep),
});
const dialBody = (org: string, contact = "txCold", phoneOrg = org) => ({
  contactId: inOrg(org, "contact", contact),
  phoneNumberId: inOrg(phoneOrg, "phone", contact, "0"),
  subject: "final_expense",
  callType: "commercial_solicitation",
  productLine: "life",
  effectiveAt: "2026-12-16T10:00:00-06:00",
});
const authorize = (headers: Headers, body: object, key: string = randomUUID()) =>
  read(authorizeRoute(post(body, { ...headers, "idempotency-key": key })));
const history = (headers: Headers, query = "") => read(historyRoute(get(`history?${query}`, headers)));

let drop: () => Promise<void>;
let one: Visitor;
let two: Visitor;
beforeAll(async () => {
  drop = await useTemporaryDatabase();
  vi.stubEnv("DEMO_MODE", "true");
  one = await newVisitor();
  two = await newVisitor();
});
afterAll(() => drop?.());
beforeEach(() => void vi.stubEnv("DEMO_MODE", "true"));
afterEach(() => void vi.unstubAllEnvs());

/** Every route that needs a session, by its file. */
const BUSINESS: Record<string, (headers: Headers) => Promise<Response>> = {
  "contacts/route.ts": (h) => contactsRoute(get("contacts", h)),
  "contacts/[id]/route.ts": (h) => contactRoute(get("contacts/x", h), params(inOrg(one.a, "contact", "txCold"))),
  "decisions/route.ts": (h) => decisionsRoute(get(`decisions?contactId=${inOrg(one.a, "contact", "txCold")}`, h)),
  "decisions/[id]/route.ts": (h) => decisionRoute(get("decisions/x", h), params(randomUUID())),
  "demo/reps/route.ts": (h) => repsRoute(get("demo/reps", h)),
  "dial/authorize/route.ts": (h) => authorizeRoute(post(dialBody(one.a), { ...h, "idempotency-key": randomUUID() })),
  "dial/preview/route.ts": (h) => previewRoute(post(dialBody(one.a), h)),
  "history/route.ts": (h) => historyRoute(get("history", h)),
  "opt-outs/route.ts": (h) => optOutsRoute(post({ contactId: inOrg(one.a, "contact", "txCold"), scope: "contact", source: "test" }, h)),
};

async function withoutDatabase(run: () => Promise<void>) {
  const spies = (["select", "transaction", "insert", "update", "execute"] as const).map((name) => vi.spyOn(getDb(), name));
  await run();
  for (const spy of spies) {
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }
}

describe("access", () => {
  it("covers every API route, so a new one can't be left out", () => {
    const files = readdirSync("src/app/api", { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith("route.ts")).sort();
    expect(files).toEqual([...Object.keys(BUSINESS), "health/route.ts", "session/route.ts"].sort());
  });

  it("refuses every business route without a valid session, before any query", async () => {
    const past = new Date(Date.now() - 1_000);
    const [claims, signature] = [one.cookie.slice(0, one.cookie.lastIndexOf(".")), one.cookie.slice(one.cookie.lastIndexOf(".") + 1)];
    const changed = signature.startsWith("A") ? `B${signature.slice(1)}` : `A${signature.slice(1)}`;
    const cookies: [string, string | undefined][] = [
      ["no cookie", undefined],
      ["nonsense", `${SESSION_COOKIE}=nonsense`],
      ["expired", cookieFor(one.id, past)],
      ["changed signature", `${claims}.${changed}`],
      ["another workspace's id", one.cookie.replace(one.id, two.id)],
      ["a later expiry", one.cookie.replace(/\.(\d{10})\./, (_, time) => `.${Number(time) + 1}.`)],
      ["another secret", cookieFor(one.id, undefined, { accessCode: CODE, secret: "x".repeat(40) })],
      ["an earlier access code", cookieFor(one.id, undefined, { accessCode: "previous-access-code", secret: SECRET })],
      ["no signature", claims],
    ];
    await withoutDatabase(async () => {
      for (const [route, send] of Object.entries(BUSINESS)) {
        for (const [name, cookie] of cookies) {
          // A real rep id in the header must not help.
          const headers = { "x-demo-rep": inOrg(one.a, "rep", "ana"), ...(cookie && { cookie }) };
          expect(await read(send(headers)), `${route}: ${name}`).toMatchObject({
            status: 401,
            body: { error: { code: "session_required" } },
          });
        }
      }
    });
  });

  it("accepts the same routes with a valid session", async () => {
    for (const [route, send] of Object.entries(BUSINESS)) {
      // Opting out would change what later tests see, and needs no second proof.
      if (route === "opt-outs/route.ts") continue;
      const { status, headers } = await read(send(as(one)));
      expect(status, route).toBe(route === "decisions/[id]/route.ts" ? 404 : 200);
      expect(headers.get("cache-control"), route).toBe("no-store");
      expect(headers.get("vary"), route).toBe("Cookie");
    }
  });

  it.each([
    ["no access code", { DEMO_ACCESS_CODE: undefined }],
    ["a short access code", { DEMO_ACCESS_CODE: "short" }],
    ["no secret", { DEMO_SESSION_SECRET: undefined }],
    ["a short secret", { DEMO_SESSION_SECRET: "short" }],
    ["a secret equal to the code", { DEMO_ACCESS_CODE: SECRET }],
  ])("stays closed with %s", async (_name, env) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    await withoutDatabase(async () => {
      for (const send of [...Object.values(BUSINESS), () => sessionRoute(post({ accessCode: CODE }))]) {
        expect(await read(send(as(one)))).toMatchObject({ status: 503, body: { error: { code: "demo_not_configured" } } });
      }
    });
    expect(proxy(new NextRequest("http://localhost/", { headers: { cookie: one.cookie } })).status).toBe(307);
  });

  it.each<[string, Headers]>([
    ["another site", { origin: "https://evil.example" }],
    ["another port", { origin: "http://localhost:8080" }],
    ["an opaque origin", { origin: "null" }],
    ["no origin", { origin: "" }],
  ])("refuses writes from %s", async (_name, headers) => {
    const before = await countRows(getDb());
    for (const route of ["dial/authorize/route.ts", "dial/preview/route.ts", "opt-outs/route.ts"]) {
      expect(await read(BUSINESS[route]({ ...as(one), ...headers }))).toMatchObject({ status: 403, body: { error: { code: "cross_origin" } } });
    }
    expect(await enter(CODE, undefined, headers)).toMatchObject({ status: 403 });
    expect(await countRows(getDb())).toEqual(before);
  });

  it("refuses oversized bodies", async () => {
    const body = { ...dialBody(one.a), productLine: "x".repeat(20_000) };
    expect(await authorize(as(one), body)).toMatchObject({ status: 413, body: { error: { code: "body_too_large" } } });
  });

  it("sends pages without a session to the access-code page", () => {
    const visit = (path: string, cookie?: string) => proxy(new NextRequest(`http://localhost${path}`, { headers: cookie ? { cookie } : {} }));
    for (const path of ["/", "/scenarios", "/history", "/anything-new", "/enterprise"]) {
      for (const cookie of [undefined, cookieFor(one.id, new Date(Date.now() - 1_000)), `${one.cookie}x`]) {
        const response = visit(path, cookie);
        expect(response.status, path).toBe(307);
        expect(new URL(response.headers.get("location")!).pathname).toBe("/enter");
      }
      expect(visit(path, one.cookie).headers.get("location"), path).toBeNull();
    }
    expect(visit("/enter").headers.get("location")).toBeNull();
    expect(visit("/history").headers.get("location")).toBe("http://localhost/enter?next=%2Fhistory");
  });

  it("checks database health only for a session", async () => {
    await withoutDatabase(async () => {
      expect(await read(healthRoute(get("health")))).toMatchObject({ status: 200, body: { status: "ok", database: "not_checked" } });
    });
    expect(await read(healthRoute(get("health", { cookie: one.cookie })))).toMatchObject({ body: { database: "ok" } });
  });
});

describe("entering", () => {
  const workspaces = () => getDb().$count(schema.demoWorkspaces);

  it("refuses a wrong code without touching the database", () =>
    withoutDatabase(async () => {
      for (const code of ["wrong-access-code", `${CODE} `, CODE.toUpperCase()]) {
        const result = await enter(code);
        expect(result).toMatchObject({ status: 401, body: { error: { code: "invalid_access_code" } } });
        expect(result.headers.get("set-cookie")).toBeNull();
      }
    }));

  it("limits tries from one address, even with the right code", () =>
    withoutDatabase(async () => {
      const from = { "x-forwarded-for": "203.0.113.9" };
      for (let i = 0; i < 10; i++) expect((await enter("wrong-access-code", undefined, from)).status).toBe(401);
      expect(await enter(CODE, undefined, from)).toMatchObject({ status: 429, body: { error: { code: "too_many_attempts" } } });
      expect((await enter("wrong-access-code")).status).toBe(401);
    }));

  it("sets a locked-down cookie", async () => {
    const { headers } = await enter(CODE, undefined, { cookie: one.cookie });
    expect(headers.get("set-cookie")).toMatch(
      /^__Host-dialguard_session=[\w.-]+; Path=\/; Expires=[^;]+; HttpOnly; Secure; SameSite=Lax$/,
    );
  });

  it("creates one workspace for a repeated request, even at the same time", async () => {
    const before = await workspaces();
    const organizations = await getDb().$count(schema.organizations);
    const key = randomUUID();
    const results = await Promise.all(Array.from({ length: 5 }, () => enter(CODE, key)));
    results.push(await enter(CODE, key));
    expect(results.map((r) => r.status)).toEqual(Array(6).fill(200));
    expect(new Set(results.map((r) => r.headers.get("set-cookie"))).size).toBe(1);
    expect(await workspaces()).toBe(before + 1);
    expect(await getDb().$count(schema.organizations)).toBe(organizations + 2);
  });

  it("keeps the workspace of a visitor who enters again", async () => {
    const before = await workspaces();
    const again = await enter(CODE, undefined, { cookie: one.cookie });
    expect(again.headers.get("set-cookie")).toContain(one.id);
    expect(await workspaces()).toBe(before);
  });

  it("leaves nothing behind when creation fails part way", async () => {
    const id = randomUUID();
    // Agency B is created after Agency A. A number it needs is already taken.
    const agencyB = seedId(id, "agency-b");
    const contactId = randomUUID();
    await getDb().insert(schema.organizations).values({ id: agencyB, name: "Conflict" });
    await getDb().insert(schema.contacts).values({ id: contactId, orgId: agencyB, name: "Conflict", state: "TX", solicitationBasis: "cold" });
    const [nadine] = await getDb().select().from(schema.phoneNumbers).where(eq(schema.phoneNumbers.contactId, inOrg(one.b, "contact", "shared"))).limit(1);
    await getDb().insert(schema.phoneNumbers).values({ ...nadine, id: randomUUID(), orgId: agencyB, contactId });
    const before = await countRows(getDb());
    await expect(openWorkspace(getDb(), id)).rejects.toThrow();
    expect(await countRows(getDb())).toEqual(before);
  });

  it("stops at the daily and total limits exactly, but still opens existing workspaces", async () => {
    const before = await workspaces();
    const room = { ...LIMITS, workspaces: before + 2 };
    const tries = await Promise.allSettled(Array.from({ length: 4 }, () => openWorkspace(getDb(), randomUUID(), room)));
    expect(tries.filter((t) => t.status === "fulfilled")).toHaveLength(2);
    for (const t of tries) if (t.status === "rejected") expect(t.reason).toMatchObject({ status: 429, code: "demo_full" });
    expect(await workspaces()).toBe(before + 2);
    await expect(openWorkspace(getDb(), randomUUID(), { ...LIMITS, workspacesPerDay: before + 2 })).rejects.toMatchObject({ code: "demo_busy" });
    expect((await openWorkspace(getDb(), one.id, room)).id).toBe(one.id);
  });

  it("gives a visitor both agencies, with the same data as the seed", async () => {
    const { body } = await read(repsRoute(get("demo/reps", { cookie: one.cookie })));
    expect(body.reps.map((r: { name: string }) => r.name)).toEqual(["Ana", "Ben", "Cara", "Dev"]);
    expect(body.otherAgencyReps.map((r: { name: string }) => r.name)).toEqual(["Eli"]);
    // Agency A's opt-out for Nadine doesn't bind Agency B.
    expect((await authorize(as(one), dialBody(one.a, "txOptedOut"))).body.outcome).toBe("blocked");
    expect((await authorize(as(one, "eli", one.b), { ...dialBody(one.b, "shared") })).body.outcome).toBe("allowed");
  });
});

describe("visitors are kept apart", () => {
  const missing = { status: 404, body: { error: { code: "not_found" } } };

  it("never finds another visitor's rep, with the same answer as for no rep", async () => {
    const before = await countRows(getDb());
    for (const [route, send] of Object.entries(BUSINESS)) {
      if (route === "demo/reps/route.ts") continue;
      for (const rep of [inOrg(two.a, "rep", "ana"), inOrg(two.b, "rep", "eli"), randomUUID()]) {
        const result = await read(send({ cookie: one.cookie, "x-demo-rep": rep }));
        expect(result, route).toMatchObject(missing);
        expect(result.body.error.message).toBe("Representative not found");
      }
    }
    expect(await countRows(getDb())).toEqual(before);
  });

  it("never finds another visitor's contacts, numbers or decisions", async () => {
    const theirs = (await authorize(as(two), dialBody(two.a))).body;
    const before = await countRows(getDb());
    const mine = as(one);
    const contactId = inOrg(two.a, "contact", "txCold");
    expect(await authorize(mine, dialBody(two.a))).toMatchObject(missing);
    expect(await authorize(mine, dialBody(one.a, "txCold", two.a))).toMatchObject(missing);
    expect(await read(previewRoute(post(dialBody(two.a), mine)))).toMatchObject(missing);
    expect(await read(optOutsRoute(post({ contactId, scope: "contact", source: "test" }, mine)))).toMatchObject(missing);
    expect(await read(optOutsRoute(post({ contactId: inOrg(one.a, "contact", "txCold"), scope: "number", phoneNumberId: inOrg(two.a, "phone", "txCold", "0"), source: "test" }, mine)))).toMatchObject(missing);
    expect(await read(contactRoute(get("contacts/x", mine), params(contactId)))).toMatchObject(missing);
    expect(await read(decisionsRoute(get(`decisions?contactId=${contactId}`, mine)))).toMatchObject(missing);
    expect(await read(decisionRoute(get("decisions/x", mine), params(theirs.decisionId)))).toMatchObject(missing);
    for (const query of [`repId=${inOrg(two.a, "rep", "ana")}`, `before=${theirs.decisionId}`]) {
      expect((await history(mine, query)).body.decisions, query).toEqual([]);
    }
    expect(await countRows(getDb())).toEqual(before);
  });

  it("keeps opt-outs, attempts, histories and idempotency keys separate", async () => {
    const [first, second] = [await newVisitor(), await newVisitor()];
    const key = randomUUID();
    const a = (await authorize(as(first), dialBody(first.a), key)).body;
    const b = (await authorize(as(second), dialBody(second.a), key)).body;
    expect([a, b]).toMatchObject([{ outcome: "allowed", replayed: false, opSeq: 1 }, { outcome: "allowed", replayed: false, opSeq: 1 }]);

    // The first visitor uses up the day's calls and opts the contact out.
    await authorize(as(first), dialBody(first.a));
    const optOut = { contactId: inOrg(first.a, "contact", "txCold"), scope: "contact", source: "test" };
    expect((await read(optOutsRoute(post(optOut, as(first))))).status).toBe(201);
    expect((await authorize(as(first), dialBody(first.a))).body.outcome).toBe("blocked");

    const untouched = await read(contactRoute(get("contacts/x", as(second)), params(inOrg(second.a, "contact", "txCold"))));
    expect(untouched.body.attempts).toHaveLength(1);
    expect((await authorize(as(second), dialBody(second.a))).body.outcome).toBe("allowed");
    const ids = async (visitor: Visitor) => (await history(as(visitor))).body.decisions.map((d: { decisionId: string }) => d.decisionId);
    const [mine, theirs] = [await ids(first), await ids(second)];
    expect([mine.length, theirs.length]).toEqual([3, 2]);
    expect(mine.filter((id: string) => theirs.includes(id))).toEqual([]);
  });

  it("still lets only one of many simultaneous requests take the last attempt", async () => {
    const visitor = await newVisitor();
    await authorize(as(visitor), dialBody(visitor.a));
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => authorize(as(visitor, i % 2 ? "ana" : "ben"), dialBody(visitor.a))),
    );
    // Waiting too long for the lock is a 409 that saves nothing.
    expect(results.filter((r) => r.status === 200 && r.body.outcome === "allowed")).toHaveLength(1);
    const attempts = await getDb().$count(schema.callAttempts, eq(schema.callAttempts.contactId, inOrg(visitor.a, "contact", "txCold")));
    expect(attempts).toBe(2);
  });
});

describe("workspace limits", () => {
  it("stops writes at the limit, but still answers a retry of a saved one", async () => {
    const visitor = await newVisitor();
    const key = randomUUID();
    const saved = (await authorize(as(visitor), dialBody(visitor.a), key)).body;
    await getDb().update(schema.demoWorkspaces).set({ writes: LIMITS.writes }).where(eq(schema.demoWorkspaces.id, visitor.id));
    const before = await countRows(getDb());
    const full = { status: 429, body: { error: { code: "workspace_full" } } };
    expect(await authorize(as(visitor), dialBody(visitor.a))).toMatchObject(full);
    expect(await read(optOutsRoute(post({ contactId: inOrg(visitor.a, "contact", "txCold"), scope: "contact", source: "test" }, as(visitor))))).toMatchObject(full);
    expect(await authorize(as(visitor), dialBody(visitor.a), key)).toMatchObject({ status: 200, body: { ...saved, replayed: true } });
    expect(await countRows(getDb())).toEqual(before);
    expect((await read(previewRoute(post(dialBody(visitor.a), as(visitor))))).status).toBe(200);
  });

  it("stays exact through the API when calls, opt-outs and retries arrive at once", async () => {
    const visitor = await newVisitor();
    const saved = randomUUID();
    expect((await authorize(as(visitor), dialBody(visitor.a), saved)).status).toBe(200);
    const stored = async () =>
      (await getDb().$count(schema.decisions, inArray(schema.decisions.orgId, [visitor.a, visitor.b]))) +
      (await getDb().$count(schema.optOuts, inArray(schema.optOuts.orgId, [visitor.a, visitor.b])));
    const before = await stored();
    await getDb().update(schema.demoWorkspaces).set({ writes: LIMITS.writes - 2 }).where(eq(schema.demoWorkspaces.id, visitor.id));

    // Different prospects, reps and agencies, so no contact lock queues them.
    const optOut = (contact: string) =>
      read(optOutsRoute(post({ contactId: inOrg(visitor.a, "contact", contact), scope: "contact", source: "test" }, as(visitor, "ben"))));
    const results = await Promise.all([
      authorize(as(visitor), dialBody(visitor.a, "txOptedOut")),
      authorize(as(visitor, "ben"), dialBody(visitor.a, "txCold")),
      authorize(as(visitor, "eli", visitor.b), dialBody(visitor.b, "shared")),
      authorize(as(visitor, "eli", visitor.b), dialBody(visitor.b, "shared")),
      optOut("txCold"),
      optOut("txCold"),
    ]);
    expect(results.filter((r) => r.status < 300)).toHaveLength(2);
    for (const r of results.filter((r) => r.status >= 300)) expect(r).toMatchObject({ status: 429, body: { error: { code: "workspace_full" } } });
    const full = await stored();
    expect(full - before).toBeLessThanOrEqual(2);

    // A saved key gets past the limit only to repeat its own answer.
    const retries = await Promise.all([
      authorize(as(visitor), dialBody(visitor.a), saved),
      authorize(as(visitor), dialBody(visitor.a, "txOptedOut"), saved),
      authorize(as(visitor, "ben"), dialBody(visitor.a), saved),
      authorize(as(visitor, "eli", visitor.b), dialBody(visitor.b, "shared"), saved),
    ]);
    expect(retries.map((r) => r.status)).toEqual([200, 422, 422, 429]);
    expect(await stored()).toBe(full);
  });

  it("creates no extra workspaces through the API when many visitors arrive at once", async () => {
    const before = await getDb().$count(schema.demoWorkspaces);
    const perDay = LIMITS.workspacesPerDay;
    LIMITS.workspacesPerDay = before + 2;
    try {
      const results = await Promise.all(Array.from({ length: 6 }, () => enter(CODE)));
      expect(results.filter((r) => r.status === 200)).toHaveLength(2);
      for (const r of results.filter((r) => r.status !== 200)) {
        expect(r).toMatchObject({ status: 429, body: { error: { code: "demo_busy" } } });
        expect(r.headers.get("set-cookie")).toBeNull();
      }
      expect(await getDb().$count(schema.demoWorkspaces)).toBe(before + 2);
    } finally {
      LIMITS.workspacesPerDay = perDay;
    }
  });

  it("counts simultaneous writes exactly", async () => {
    const visitor = await newVisitor();
    const actor = { workspaceId: visitor.id, orgId: visitor.a, repId: inOrg(visitor.a, "rep", "ana") };
    const claims = await Promise.allSettled(Array.from({ length: 8 }, () => claimWrite(getDb(), actor, undefined, 3)));
    expect(claims.filter((c) => c.status === "fulfilled")).toHaveLength(3);
  });

  it("closes an expired workspace even with a correctly signed cookie, and keeps its records", async () => {
    const visitor = await newVisitor();
    await authorize(as(visitor), dialBody(visitor.a));
    await getDb()
      .update(schema.demoWorkspaces)
      .set({ createdAt: sql`now() - interval '8 days'`, expiresAt: sql`now() - interval '1 day'` })
      .where(eq(schema.demoWorkspaces.id, visitor.id));
    const headers = { ...as(visitor), cookie: cookieFor(visitor.id) };
    for (const [route, send] of Object.entries(BUSINESS)) {
      expect((await read(send(headers))).status, route).toBe(401);
    }
    expect(await getDb().$count(schema.decisions, inArray(schema.decisions.orgId, [visitor.a]))).toBe(1);
  });
});
