import { randomUUID } from "node:crypto";

import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import { AGENCY_A_ID, AGENCY_B_ID, type Executor, seedId } from "@/db/seed";
import { scenarios } from "@/demo/scenarios";
import { evaluate, type Facts, type PolicySnapshot } from "@/engine";
import { authorize } from "@/server/authorize";
import { listDecisions } from "@/server/decisions";
import type { ServiceError } from "@/server/errors";
import type { Actor } from "@/server/facts";
import { recordOptOut } from "@/server/opt-out";
import { preview } from "@/server/preview";
import type { DialRequest } from "@/server/requests";
import {
  countRows,
  createTenant,
  decisionRow,
  expectRejected,
  rolledBack,
  ruleRow,
  useTemporaryDatabase,
} from "./helpers";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let drop: () => Promise<void>;
beforeAll(async () => {
  drop = await useTemporaryDatabase();
});
afterAll(() => drop?.());

const rep = (orgId: string, key: string): Actor => ({ orgId, repId: seedId(orgId, "rep", key) });
const ana = rep(AGENCY_A_ID, "ana");
const ben = rep(AGENCY_A_ID, "ben");
const eli = rep(AGENCY_B_ID, "eli");

// Wednesday 10:00 in Chicago: every rule passes for a new Texas contact, so
// Agency A's limit of 2 attempts a day decides.
const TEN_AM = "2026-12-16T16:00:00.000Z";

/** A new committed contact with two numbers. */
async function newContact(orgId = AGENCY_A_ID, state = "TX") {
  const contactId = randomUUID();
  const phones = [randomUUID(), randomUUID()];
  await getDb().insert(schema.contacts).values({
    id: contactId,
    orgId,
    name: "Test contact",
    state,
    solicitationBasis: "cold",
  });
  await getDb().insert(schema.phoneNumbers).values(
    phones.map((id) => ({
      id,
      orgId,
      contactId,
      e164: `+1${Math.floor(Math.random() * 1e13)}`.padEnd(9, "0"),
      tzCandidates: [state === "FL" ? "America/New_York" : "America/Chicago"],
      onStateDnc: false,
    })),
  );
  const request = (patch: Partial<DialRequest> = {}): DialRequest => ({
    contactId,
    phoneNumberId: phones[0],
    subject: "final_expense",
    callType: "commercial_solicitation",
    productLine: "life",
    effectiveAt: TEN_AM,
    ...patch,
  });
  return { contactId, phones, request };
}

const dial = (actor: Actor, request: DialRequest, key: string = randomUUID(), db: Executor = getDb()) =>
  authorize(db, actor, request, key);

/** What is stored for a contact. */
async function stored(contactId: string, db: Executor = getDb()) {
  const { contacts, callAttempts, decisions, optOuts } = schema;
  const [contact] = await db.select().from(contacts).where(eq(contacts.id, contactId));
  return {
    opSeq: contact.opSeq,
    attempts: await db.select().from(callAttempts).where(eq(callAttempts.contactId, contactId)).orderBy(asc(callAttempts.opSeq)),
    decisions: await db.select().from(decisions).where(eq(decisions.contactId, contactId)).orderBy(asc(decisions.opSeq)),
    optOuts: await db.select().from(optOuts).where(eq(optOuts.contactId, contactId)),
  };
}

const deciding = (result: { evidence: { result: string; ruleKey: string }[] }) =>
  result.evidence.filter((e) => e.result === "blocked" || e.result === "review").map((e) => e.ruleKey);

const rejection = (promise: Promise<unknown>) =>
  promise.then(
    () => { throw new Error("The request was accepted"); },
    (error: ServiceError) => ({ status: error.status, code: error.code, retryable: error.retryable }),
  );
const NOT_FOUND = { status: 404, code: "not_found", retryable: false };
const LOCKED = { status: 409, code: "lock_timeout", retryable: true };
const KEY_REUSE = { status: 422, code: "idempotency_key_reuse", retryable: false };

describe("authorize", () => {
  it("stores the decision, its snapshots and the attempt together", async () => {
    const { contactId, phones, request } = await newContact();
    const result = await dial(ana, request());
    expect(result).toMatchObject({ outcome: "allowed", opSeq: 1, effectiveAt: TEN_AM, replayed: false, problems: [] });
    // The simulated call time and the server's own time are separate.
    expect(result.processedAt).not.toBe(result.effectiveAt);

    const after = await stored(contactId);
    expect(after.opSeq).toBe(1);
    expect(after.attempts).toMatchObject([
      { id: result.attemptId, orgId: AGENCY_A_ID, repId: ana.repId, phoneNumberId: phones[0], status: "reserved", opSeq: 1 },
    ]);
    expect(after.decisions).toMatchObject([
      { id: result.decisionId, attemptId: result.attemptId, outcome: "allowed", engineVersion: "0.3.0", timeSimulated: true },
    ]);
    const { policySnapshot, inputSnapshot } = after.decisions[0];
    expect((policySnapshot as PolicySnapshot).sets.map((s) => [s.layer, s.version, s.rules.length]).sort()).toEqual([
      ["agency", 2, 5],
      ["mandatory", 1, 1],
      ["statutory", 4, 4],
    ]);
    expect(inputSnapshot).toMatchObject({ effectiveAt: TEN_AM, facts: { contact: { id: contactId }, attempts: [] } });
  });

  it("reserves nothing for blocked and review_required decisions", async () => {
    const texas = await newContact();
    const late = await dial(ana, texas.request({ effectiveAt: "2026-12-17T04:00:00.000Z" }));
    expect(late).toMatchObject({ outcome: "blocked", attemptId: null });
    const california = await newContact(AGENCY_A_ID, "CA");
    const unsupported = await dial(ana, california.request());
    expect(unsupported).toMatchObject({ outcome: "review_required", attemptId: null });
    for (const { contactId } of [texas, california]) {
      expect(await stored(contactId)).toMatchObject({ opSeq: 1, attempts: [], decisions: [{}] });
    }
  });

  it("uses the server's time when effectiveAt is omitted, and a later retry matches", async () => {
    const { contactId, request } = await newContact();
    const key = randomUUID();
    const first = await dial(ana, request({ effectiveAt: null }), key);
    expect(first.effectiveAt).toBe(first.processedAt);
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect(await dial(ana, request({ effectiveAt: null }), key)).toEqual({ ...first, replayed: true });
    expect(await stored(contactId)).toMatchObject({ opSeq: 1, decisions: [{}] });
  });
});

describe("simulated call times", () => {
  const SIMULATION = "Simulation only: checks pass at the simulated time. This does not authorize a call now.";

  it("are marked in the response, the retry, the list and the database", async () => {
    const { contactId, request } = await newContact();
    const key = randomUUID();
    const first = await dial(ana, request(), key);
    const retry = await dial(ana, request(), key);
    const [listed] = await listDecisions(getDb(), ana, { contactId, limit: 1 });
    for (const result of [first, retry, listed]) {
      expect(result).toMatchObject({ outcome: "allowed", simulatedTime: true, message: SIMULATION });
    }
    const now = await dial(ana, request({ effectiveAt: null }));
    expect(now).toMatchObject({ simulatedTime: false, effectiveAt: now.processedAt });
    expect(now.message).not.toContain("Simulation");
    expect((await stored(contactId)).decisions.map((d) => d.timeSimulated)).toEqual([true, false]);
  });

  it("can't be stored as real: an unmarked decision must use the server's time", () =>
    rolledBack(async (tx) => {
      const tenant = await createTenant(tx);
      await expectRejected(
        tx,
        (t) => t.insert(schema.decisions).values({ ...decisionRow(tenant), timeSimulated: false }),
        { code: "23514", constraint: "decisions_time_simulated_check" },
      );
    }));
});

describe("policy snapshots", () => {
  it("hold one complete version per layer while new versions are published", async () => {
    const db = getDb();
    const orgId = randomUUID();
    await db.insert(schema.organizations).values({ id: orgId, name: "Publishing org" });
    const actor: Actor = { orgId, repId: randomUUID() };
    await db.insert(schema.reps).values({ id: actor.repId, orgId, name: "Test rep", licensesKnown: true });
    // Version n has n rules, all tagged with n, so a mixed snapshot shows.
    const publish = (version: number) =>
      db.transaction(async (tx) => {
        const [set] = await tx.insert(schema.policySets).values({ orgId, layer: "agency", version }).returning();
        await tx.insert(schema.policyRules).values(
          Array.from({ length: version }, (_, i) => ({ ...ruleRow(set.id), ruleKey: `R${i}`, citationLabel: `v${version}` })),
        );
        await tx
          .update(schema.policySets)
          .set({ status: "retired" })
          .where(and(eq(schema.policySets.orgId, orgId), eq(schema.policySets.status, "active")));
        await tx.update(schema.policySets).set({ status: "active" }).where(eq(schema.policySets.id, set.id));
      });
    await publish(1);

    const contacts = await Promise.all(Array.from({ length: 4 }, () => newContact(orgId)));
    let publishing = true;
    const decide = async ({ contactId, request }: (typeof contacts)[number]) => {
      while (publishing) await dial(actor, request());
      return (await stored(contactId)).decisions;
    };
    const deciding = Promise.all(contacts.map(decide));
    try {
      for (let version = 2; version <= 12; version++) await publish(version);
    } finally {
      publishing = false;
    }
    const decisions = (await deciding).flat();

    const seen = new Set<number>();
    for (const decision of decisions) {
      const { sets } = decision.policySnapshot as PolicySnapshot;
      expect(sets.map((s) => s.layer).sort()).toEqual(["agency", "mandatory", "statutory"]);
      const agency = sets.find((s) => s.layer === "agency")!;
      seen.add(agency.version);
      expect(agency.rules).toHaveLength(agency.version);
      for (const rule of agency.rules) expect(rule).toMatchObject({ citationLabel: `v${agency.version}` });
      expect(decision.problems).toEqual([]);
      const used = decision.evidence.filter((e) => e.layer === "agency");
      expect(used.map((e) => [e.policySetId, e.policyVersion])).toEqual(used.map(() => [agency.id, agency.version]));
      expect(used).toHaveLength(agency.version);
    }
    expect(seen.size).toBeGreaterThan(2);
  });
});

describe("concurrent authorizations", () => {
  it("allows exactly one of two calls when one attempt is left (20 runs)", async () => {
    for (let run = 0; run < 20; run++) {
      const { contactId, phones, request } = await newContact();
      await dial(ana, request());
      // Different reps and different numbers.
      const results = await Promise.all([
        dial(ana, request()),
        dial(ben, request({ phoneNumberId: phones[1] })),
      ]);
      expect(results.map((r) => r.outcome).sort()).toEqual(["allowed", "blocked"]);
      expect(deciding(results.find((r) => r.outcome === "blocked")!)).toEqual(["AG-DAILY"]);
      const after = await stored(contactId);
      expect(after.attempts).toHaveLength(2);
      expect(after.decisions.map((d) => d.opSeq)).toEqual([1, 2, 3]);
      expect(after.decisions.map((d) => d.outcome)).toEqual(["allowed", "allowed", "blocked"]);
    }
  });

  it("holds the limit with 8 simultaneous calls", async () => {
    const { contactId, phones, request } = await newContact();
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => dial(i % 2 ? ana : ben, request({ phoneNumberId: phones[i % 2] }))),
    );
    expect(results.filter((r) => r.outcome === "allowed")).toHaveLength(2);
    expect(results.map((r) => r.opSeq).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect((await stored(contactId)).attempts).toHaveLength(2);
  });

  it("applies the same-subject limit across reps and numbers", async () => {
    const { contactId, phones, request } = await newContact(AGENCY_A_ID, "FL");
    // Three calls over two local days, so AG-DAILY isn't the limit reached.
    for (const [i, at] of ["2026-12-15T19:00:00Z", "2026-12-15T22:00:00Z", "2026-12-16T14:00:00Z"].entries()) {
      const result = await dial(i % 2 ? ana : ben, request({ phoneNumberId: phones[i % 2], effectiveAt: at }));
      expect(result.outcome).toBe("allowed");
    }
    for (const [actor, phoneNumberId] of [[ana, phones[0]], [ben, phones[1]]] as const) {
      const fourth = await dial(actor, request({ phoneNumberId, effectiveAt: "2026-12-16T15:00:00Z" }));
      expect(fourth.outcome).toBe("blocked");
      expect(deciding(fourth)).toEqual(["FL-CONSERVATIVE-FREQ"]);
    }
    expect((await stored(contactId)).attempts).toHaveLength(3);
  });
});

describe("opt-outs", () => {
  it("orders opt-outs and authorizations by op_seq (20 races)", async () => {
    let optOutBeforeACall = 0;
    let callBeforeOptOut = 0;
    for (let run = 0; run < 20; run++) {
      const { contactId, phones, request } = await newContact();
      const optOut = () => recordOptOut(getDb(), ben, { contactId, scope: "contact", source: "asked_on_call" });
      // An opt-out needs fewer round trips to reach the lock, so it starts a
      // little later in each run. That covers both orders and the overlap.
      const delay = new Promise((resolve) => setTimeout(resolve, run * 10));
      await Promise.all([
        dial(ana, request()),
        dial(ben, request({ phoneNumberId: phones[1] })),
        delay.then(optOut),
      ]);

      const after = await stored(contactId);
      const optOutSeq = after.optOuts[0].opSeq;
      expect([optOutSeq, ...after.decisions.map((d) => d.opSeq)].sort()).toEqual([1, 2, 3]);
      for (const decision of after.decisions) {
        const before = decision.opSeq < optOutSeq;
        if (before) callBeforeOptOut++;
        else optOutBeforeACall++;
        expect(decision.outcome).toBe(before ? "allowed" : "blocked");
        expect(deciding(decision)).toEqual(before ? [] : ["OPTOUT-SELLER"]);
      }
      expect(after.attempts).toHaveLength(after.decisions.filter((d) => d.opSeq < optOutSeq).length);
    }
    expect(callBeforeOptOut).toBeGreaterThan(0);
    expect(optOutBeforeACall).toBeGreaterThan(0);
    console.info(`Opt-out races: ${callBeforeOptOut} calls ordered before the opt-out, ${optOutBeforeACall} after`);
  });

  it("blocks every rep and number after a contact-wide opt-out", async () => {
    const { contactId, phones, request } = await newContact();
    await recordOptOut(getDb(), ana, { contactId, scope: "contact", source: "asked_on_call" });
    for (const actor of [ana, ben]) {
      for (const phoneNumberId of phones) {
        const result = await dial(actor, request({ phoneNumberId }));
        expect([result.outcome, deciding(result)]).toEqual(["blocked", ["OPTOUT-SELLER"]]);
      }
    }
  });

  it("limits a number opt-out to that number", async () => {
    const { contactId, phones, request } = await newContact();
    await recordOptOut(getDb(), ana, { contactId, scope: "number", phoneNumberId: phones[0], source: "asked_on_call" });
    expect((await dial(ben, request())).outcome).toBe("blocked");
    expect((await dial(ben, request({ phoneNumberId: phones[1] }))).outcome).toBe("allowed");
  });

  it("records a repeated opt-out once, even at the same time", async () => {
    const { contactId } = await newContact();
    const results = await Promise.all(
      [ana, ben, ana, ben].map((actor) => recordOptOut(getDb(), actor, { contactId, scope: "contact", source: "asked_on_call" })),
    );
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.optOutId)).size).toBe(1);
    expect(await stored(contactId)).toMatchObject({ opSeq: 1, optOuts: [{}] });
    const events = await getDb().select().from(schema.auditEvents).where(eq(schema.auditEvents.contactId, contactId));
    expect(events).toMatchObject([{ type: "opt_out.recorded", opSeq: 1 }]);
  });
});

describe("idempotency", () => {
  it("reserves one attempt for simultaneous identical requests (10 runs)", async () => {
    for (let run = 0; run < 10; run++) {
      const { contactId, request } = await newContact();
      const key = randomUUID();
      const results = await Promise.all(Array.from({ length: 5 }, () => dial(ana, request(), key)));
      expect(results.filter((r) => !r.replayed)).toHaveLength(1);
      const { decisionId, attemptId } = results[0];
      for (const result of results) expect(result).toEqual({ ...results[0], replayed: result.replayed });
      const after = await stored(contactId);
      expect(after).toMatchObject({ opSeq: 1, attempts: [{ id: attemptId }], decisions: [{ id: decisionId }] });
    }
  });

  it("accepts one of two simultaneous requests for different contacts (20 runs)", async () => {
    for (let run = 0; run < 20; run++) {
      const [a, b] = [await newContact(), await newContact()];
      const key = randomUUID();
      const results = await Promise.allSettled([dial(ana, a.request(), key), dial(ana, b.request(), key)]);
      const accepted = results.findIndex((r) => r.status === "fulfilled");
      const rejected = results.find((r) => r.status === "rejected");
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(rejected?.reason).toMatchObject({ status: 422, code: "idempotency_key_reuse" });
      const after = [await stored(a.contactId), await stored(b.contactId)];
      expect(after[accepted]).toMatchObject({ opSeq: 1, attempts: [{}], decisions: [{}] });
      expect(after[1 - accepted]).toMatchObject({ opSeq: 0, attempts: [], decisions: [] });
    }
  });

  it("rejects a reused key when any detail or the rep differs", async () => {
    const { contactId, phones, request } = await newContact();
    const key = randomUUID();
    await dial(ana, request(), key);
    const changed: [Actor, Partial<DialRequest>][] = [
      [ana, { phoneNumberId: phones[1] }],
      [ana, { subject: "mortgage_protection" }],
      [ana, { productLine: null }],
      [ana, { effectiveAt: null }],
      [ben, {}],
    ];
    const results = await Promise.all(changed.map(([actor, patch]) => rejection(dial(actor, request(patch), key))));
    expect(results).toEqual(changed.map(() => KEY_REUSE));
    expect(await stored(contactId)).toMatchObject({ opSeq: 1, attempts: [{}], decisions: [{}] });
  });

  it("returns the original decision after circumstances change", async () => {
    const { contactId, request } = await newContact();
    const key = randomUUID();
    const first = await dial(ana, request(), key);
    await recordOptOut(getDb(), ben, { contactId, scope: "contact", source: "asked_on_call" });
    expect(await dial(ana, request(), key)).toEqual({ ...first, replayed: true });
    expect((await dial(ana, request())).outcome).toBe("blocked");
  });

  it("keeps keys separate between tenants", async () => {
    const [a, b] = [await newContact(), await newContact(AGENCY_B_ID)];
    const key = randomUUID();
    const results = await Promise.all([dial(ana, a.request(), key), dial(eli, b.request(), key)]);
    expect(results.map((r) => [r.outcome, r.replayed])).toEqual([["allowed", false], ["allowed", false]]);
  });
});

describe("failures", () => {
  // A trigger in this temporary database fails one insert. The application code
  // has no test hooks.
  it.each(["decisions", "idempotency_keys"])("rolls back everything when the %s insert fails", async (table) => {
    const column = table === "decisions" ? "idempotency_key" : "key";
    const { contactId, request } = await newContact();
    const key = `fail-${randomUUID()}`;
    await getDb().execute(sql.raw(`
      create function inject_failure() returns trigger language plpgsql as $$
      begin
        if not exists (select 1 from call_attempts where contact_id = '${contactId}') then
          raise exception 'no attempt was reserved first';
        end if;
        raise exception 'injected failure' using errcode = 'P0099';
      end $$`));
    await getDb().execute(sql.raw(
      `create trigger inject_failure before insert on ${table} for each row when (new.${column} = '${key}') execute function inject_failure()`,
    ));
    try {
      await expect(dial(ana, request(), key)).rejects.toMatchObject({ cause: { code: "P0099" } });
      expect(await stored(contactId)).toEqual({ opSeq: 0, attempts: [], decisions: [], optOuts: [] });
    } finally {
      await getDb().execute(sql.raw(`drop function inject_failure cascade`));
    }
    // The key wasn't used up.
    expect(await dial(ana, request(), key)).toMatchObject({ outcome: "allowed", opSeq: 1, replayed: false });
  });

  it("returns a retryable conflict when a lock isn't released in time", async () => {
    const { contactId, phones, request } = await newContact();
    const key = randomUUID();
    await rolledBack(async (holder) => {
      await holder.select().from(schema.contacts).where(eq(schema.contacts.id, contactId)).for("update");
      const started = Date.now();
      // The second waits for the first's idempotency key, not for the contact.
      const results = await Promise.all([
        rejection(dial(ana, request(), key)),
        rejection(dial(ana, request(), key)),
        rejection(dial(ben, request({ phoneNumberId: phones[1] }))),
        rejection(recordOptOut(getDb(), ben, { contactId, scope: "contact", source: "asked_on_call" })),
      ]);
      expect(results).toEqual([LOCKED, LOCKED, LOCKED, LOCKED]);
      expect(Date.now() - started).toBeGreaterThan(1_900);
      expect(Date.now() - started).toBeLessThan(8_000);
    });
    expect(await stored(contactId)).toEqual({ opSeq: 0, attempts: [], decisions: [], optOuts: [] });
    expect(await dial(ana, request(), key)).toMatchObject({ outcome: "allowed", opSeq: 1, replayed: false });
  });

  it("doesn't make calls to other contacts wait", async () => {
    const [locked, free] = [await newContact(), await newContact()];
    await rolledBack(async (holder) => {
      await holder.select().from(schema.contacts).where(eq(schema.contacts.id, locked.contactId)).for("update");
      expect((await dial(ana, free.request())).outcome).toBe("allowed");
    });
  });

  it.each(["mandatory", "statutory"] as const)("needs review without an active %s policy", async (layer) => {
    const { contactId, request } = await newContact();
    await rolledBack(async (tx) => {
      await tx
        .update(schema.policySets)
        .set({ status: "retired" })
        .where(and(isNull(schema.policySets.orgId), eq(schema.policySets.layer, layer), eq(schema.policySets.status, "active")));
      const result = await dial(ana, request(), undefined, tx);
      expect(result).toMatchObject({ outcome: "review_required", attemptId: null, nextCheckAt: null });
      expect(result.problems).toContain(`Missing ${layer} policy set`);
      expect((await preview(tx, ana, request())).outcome).toBe("review_required");
      expect((await stored(contactId, tx)).decisions).toMatchObject([{ problems: result.problems }]);
    });
  });
});

describe("tenant and ownership checks", () => {
  it("every service treats another tenant's records as not found", async () => {
    const [a, b, sibling] = [await newContact(), await newContact(AGENCY_B_ID), await newContact()];
    const imposter: Actor = { orgId: AGENCY_A_ID, repId: eli.repId };
    const mixed: [string, Actor, DialRequest][] = [
      ["another tenant's contact", eli, a.request()],
      ["another tenant's number", ana, a.request({ phoneNumberId: b.phones[0] })],
      ["own number on another tenant's contact", eli, a.request({ phoneNumberId: b.phones[0] })],
      ["another contact's number", ana, a.request({ phoneNumberId: sibling.phones[0] })],
      ["a rep from another tenant", imposter, a.request()],
      ["a contact that doesn't exist", ana, a.request({ contactId: randomUUID() })],
    ];
    const db = getDb();
    for (const [name, actor, request] of mixed) {
      expect(await rejection(dial(actor, request)), name).toEqual(NOT_FOUND);
      expect(await rejection(preview(db, actor, request)), name).toEqual(NOT_FOUND);
    }
    const { contactId } = a;
    const source = "asked_on_call";
    expect(await rejection(recordOptOut(db, eli, { contactId, scope: "contact", source }))).toEqual(NOT_FOUND);
    for (const phoneNumberId of [b.phones[0], sibling.phones[0]]) {
      expect(await rejection(recordOptOut(db, ana, { contactId, scope: "number", phoneNumberId, source }))).toEqual(NOT_FOUND);
    }
    expect(await rejection(listDecisions(db, eli, { contactId, limit: 20 }))).toEqual(NOT_FOUND);
    for (const contact of [a, b, sibling]) {
      expect(await stored(contact.contactId)).toEqual({ opSeq: 0, attempts: [], decisions: [], optOuts: [] });
    }
  });

  it("an opt-out at one agency doesn't block another agency calling the same person", async () => {
    // Seeded: the same number, opted out at Agency A only.
    const request = (orgId: string, key: string) => ({
      contactId: seedId(orgId, "contact", key),
      phoneNumberId: seedId(orgId, "phone", key, "0"),
      subject: "final_expense" as const,
      callType: "commercial_solicitation" as const,
      productLine: "life",
      effectiveAt: TEN_AM,
    });
    expect((await dial(ben, request(AGENCY_A_ID, "txOptedOut"))).outcome).toBe("blocked");
    expect((await dial(eli, request(AGENCY_B_ID, "shared"))).outcome).toBe("allowed");
  });
});

describe("preview", () => {
  it("writes nothing, takes no lock and isn't authoritative", async () => {
    const { contactId, request } = await newContact();
    const before = await countRows(getDb());
    await rolledBack(async (holder) => {
      await holder.select().from(schema.contacts).where(eq(schema.contacts.id, contactId)).for("update");
      const result = await preview(getDb(), ana, request());
      expect(result).toMatchObject({
        authoritative: false,
        outcome: "allowed",
        simulatedTime: true,
        message: "Simulation only: checks pass at the simulated time. This does not authorize a call.",
      });
      expect(result).not.toHaveProperty("attemptId");
      expect(result).not.toHaveProperty("decisionId");
    });
    expect(await preview(getDb(), ana, request({ effectiveAt: null }))).toMatchObject({ authoritative: false, simulatedTime: false });
    expect(await countRows(getDb())).toEqual(before);
    expect((await stored(contactId)).opSeq).toBe(0);
  });

  it("runs in a transaction that Postgres keeps read-only", async () => {
    const modes: string[] = [];
    const db = getDb();
    const spied = new Proxy(db, {
      get: (target, property) =>
        property === "transaction"
          ? (run: (tx: Executor) => Promise<unknown>, config: object) =>
              target.transaction(async (tx) => {
                const { rows } = await tx.execute<{ transaction_read_only: string }>(sql`show transaction_read_only`);
                modes.push(rows[0].transaction_read_only);
                return run(tx);
              }, config)
          : Reflect.get(target, property),
    });
    const { request } = await newContact();
    await preview(spied, ana, request());
    expect(modes).toEqual(["on"]);
  });
});

describe("stored decisions", () => {
  it.each(scenarios)("$id gives the planned outcome and replays from its snapshots", async (scenario) => {
    await rolledBack(async (tx) => {
      const contactId = seedId(AGENCY_A_ID, "contact", scenario.contact);
      const result = await dial(
        rep(AGENCY_A_ID, scenario.rep),
        {
          contactId,
          phoneNumberId: seedId(AGENCY_A_ID, "phone", scenario.contact, `${scenario.phone}`),
          subject: scenario.subject,
          callType: scenario.callType,
          productLine: scenario.productLine,
          effectiveAt: new Date(scenario.effectiveAt).toISOString(),
        },
        undefined,
        tx,
      );
      expect([result.outcome, result.problems]).toEqual([scenario.expected, []]);
      expect(result.attemptId !== null).toBe(scenario.expected === "allowed");

      // Change the live data. The replay must not depend on it.
      await tx.update(schema.contacts).set({ state: "NV", solicitationBasis: "unknown" }).where(eq(schema.contacts.id, contactId));
      await tx.update(schema.policySets).set({ status: "retired" }).where(eq(schema.policySets.status, "active"));

      const [row] = await tx.select().from(schema.decisions).where(eq(schema.decisions.id, result.decisionId));
      const input = row.inputSnapshot as { effectiveAt: string; facts: Facts };
      expect(evaluate(input.facts, row.policySnapshot as PolicySnapshot, input.effectiveAt)).toEqual({
        engineVersion: row.engineVersion,
        effectiveAt: row.effectiveAt.toISOString(),
        outcome: row.outcome,
        message: row.message,
        nextCheckAt: row.nextCheckAt?.toISOString() ?? null,
        evidence: row.evidence,
        problems: row.problems,
      });
    });
  });

  it("lists a contact's decisions, newest first", async () => {
    const { contactId, request } = await newContact();
    for (let i = 0; i < 3; i++) await dial(ana, request());
    const list = await listDecisions(getDb(), ben, { contactId, limit: 2 });
    expect(list.map((d) => [d.opSeq, d.outcome])).toEqual([[3, "blocked"], [2, "allowed"]]);
    expect(list[0].evidence).toHaveLength(11);
  });
});
