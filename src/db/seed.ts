import { createHash } from "node:crypto";

import { and, eq, isNull, lt } from "drizzle-orm";
import type { NeonQueryResultHKT } from "drizzle-orm/neon-serverless";
import type { PgDatabase } from "drizzle-orm/pg-core";

import { type ContactSeed, demoContacts, reps as demoReps } from "@/demo/data";
import {
  agencyARules,
  agencyWindowRule,
  mandatoryRules,
  type PolicyRuleSeed,
  statutoryRules,
} from "@/demo/policies";
import * as schema from "./schema";

/** The shared client or an open transaction. */
export type Executor = PgDatabase<NeonQueryResultHKT, typeof schema>;

// The seed only inserts missing rows. It never updates, deletes or truncates,
// so it can be repeated safely. Stable ids are what make a repeat a no-op.
export function seedId(...parts: string[]): string {
  const hex = createHash("sha256").update(parts.join("/")).digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

export const AGENCY_A_ID = seedId("organization", "agency-a");
export const AGENCY_B_ID = seedId("organization", "agency-b");

async function seedPolicySet(
  db: Executor,
  set: {
    orgId: string | null;
    layer: (typeof schema.policyLayer.enumValues)[number];
    version: number;
    rules: PolicyRuleSeed[];
    retire?: boolean;
  },
) {
  const [created] = await db
    .insert(schema.policySets)
    .values({
      id: seedId("policy-set", set.orgId ?? "global", set.layer, `${set.version}`),
      orgId: set.orgId,
      layer: set.layer,
      version: set.version,
    })
    .onConflictDoNothing()
    .returning();
  // Already seeded. Its rules are immutable, so there is nothing to add.
  if (!created) return;

  await db
    .insert(schema.policyRules)
    .values(set.rules.map((rule) => ({ ...rule, policySetId: created.id })));

  // A new version replaces the active one through the normal lifecycle.
  await db
    .update(schema.policySets)
    .set({ status: "retired" })
    .where(
      and(
        set.orgId
          ? eq(schema.policySets.orgId, set.orgId)
          : isNull(schema.policySets.orgId),
        eq(schema.policySets.layer, set.layer),
        eq(schema.policySets.status, "active"),
        lt(schema.policySets.version, set.version),
      ),
    );
  const isThisSet = eq(schema.policySets.id, created.id);
  await db.update(schema.policySets).set({ status: "active" }).where(isThisSet);
  if (set.retire) {
    await db
      .update(schema.policySets)
      .set({ status: "retired" })
      .where(isThisSet);
  }
}

async function seedRep(
  db: Executor,
  orgId: string,
  key: string,
  rep: (typeof demoReps)[keyof typeof demoReps],
) {
  const id = seedId(orgId, "rep", key);
  await db
    .insert(schema.reps)
    .values({ id, orgId, name: rep.name, licensesKnown: rep.licensesKnown })
    .onConflictDoNothing();
  if (rep.licenses.length > 0) {
    await db
      .insert(schema.repLicenses)
      .values(
        rep.licenses.map((license) => ({
          orgId,
          repId: id,
          ...license,
          status: "active" as const,
          expiresOn: "2028-12-31",
        })),
      )
      .onConflictDoNothing();
  }
}

async function seedContact(
  db: Executor,
  orgId: string,
  key: string,
  contact: ContactSeed,
) {
  const contactId = seedId(orgId, "contact", key);
  const phoneId = (index: number) => seedId(orgId, "phone", key, `${index}`);
  const attempts = contact.attempts ?? [];

  const [created] = await db
    .insert(schema.contacts)
    .values({
      id: contactId,
      orgId,
      name: contact.name,
      state: contact.state,
      solicitationBasis: contact.basis,
      lastPurchaseAt: contact.lastPurchaseAt
        ? new Date(contact.lastPurchaseAt)
        : null,
      lastInquiryAt: contact.lastInquiryAt
        ? new Date(contact.lastInquiryAt)
        : null,
      // Operations 1..n are the rows inserted below.
      opSeq: attempts.length + (contact.optOut ? 1 : 0),
    })
    .onConflictDoNothing()
    .returning();
  // Separate from the history below, so databases seeded before call requests
  // existed get them too.
  const addCallRequests = async () => {
    const requests = contact.callRequests ?? [];
    if (requests.length === 0) return;
    await db
      .insert(schema.callRequests)
      .values(
        requests.map((request, index) => ({
          id: seedId(orgId, "call-request", key, `${index}`),
          orgId,
          contactId,
          phoneNumberId:
            request.phone === undefined ? null : phoneId(request.phone),
          requestedAt: new Date(request.at),
          source: request.source,
        })),
      )
      .onConflictDoNothing();
  };

  // The contact and its history are written together. If the contact exists,
  // leave it alone: op_seq may have moved on since it was seeded.
  if (!created) return addCallRequests();

  await db.insert(schema.phoneNumbers).values(
    contact.phones.map((phone, index) => ({
      id: phoneId(index),
      orgId,
      contactId,
      e164: phone.e164,
      tzCandidates: phone.tz,
      onStateDnc: phone.onStateDnc,
    })),
  );
  await addCallRequests();

  if (attempts.length > 0) {
    await db.insert(schema.callAttempts).values(
      attempts.map((attempt, index) => ({
        id: seedId(orgId, "attempt", key, `${index}`),
        orgId,
        repId: seedId(orgId, "rep", attempt.rep),
        contactId,
        phoneNumberId: phoneId(attempt.phone),
        subject: attempt.subject,
        callType: "commercial_solicitation",
        productLine: "life",
        status: "completed" as const,
        opSeq: index + 1,
        effectiveAt: new Date(attempt.at),
      })),
    );
  }

  if (contact.optOut) {
    const { rep, phone, source } = contact.optOut;
    const scope = phone === undefined ? "contact" : "number";
    const phoneNumberId = phone === undefined ? null : phoneId(phone);
    const optOutId = seedId(orgId, "opt-out", key);
    const repId = seedId(orgId, "rep", rep);
    const opSeq = attempts.length + 1;
    await db.insert(schema.optOuts).values({
      id: optOutId,
      orgId,
      contactId,
      phoneNumberId,
      scope,
      recordedByRepId: repId,
      opSeq,
      source,
    });
    await db.insert(schema.auditEvents).values({
      id: seedId(orgId, "audit", "opt-out", key),
      orgId,
      contactId,
      actorRepId: repId,
      type: "opt_out.recorded",
      opSeq,
      payload: { optOutId, scope, phoneNumberId, source, synthetic: true },
    });
  }
}

/** Seeds the full demo agency. Also used for each visitor's workspace. */
export async function seedOrg(db: Executor, orgId: string, name = "Agency A") {
  await db.transaction(async (tx) => {
    await tx
      .insert(schema.organizations)
      .values({ id: orgId, name })
      .onConflictDoNothing();
    for (const [key, rep] of Object.entries(demoReps)) {
      await seedRep(tx, orgId, key, rep);
    }
    for (const [key, contact] of Object.entries(demoContacts)) {
      await seedContact(tx, orgId, key, contact);
    }
    // The plan does not define v0's rules, so it has the default window only.
    await seedPolicySet(tx, {
      orgId,
      layer: "agency",
      version: 0,
      rules: [agencyWindowRule],
      retire: true,
    });
    // v1 used the key FL-CONSERVATIVE for two rules. v2 gives each its own key.
    // Databases seeded before v2 keep v1 as a retired version.
    await seedPolicySet(tx, {
      orgId,
      layer: "agency",
      version: 2,
      rules: agencyARules,
    });
  });
}

async function seedGlobalPolicies(db: Executor) {
  await db.transaction(async (tx) => {
    await seedPolicySet(tx, {
      orgId: null,
      layer: "mandatory",
      version: 1,
      rules: mandatoryRules,
    });
    // v1 exempted contacts on a relationship label alone, and v2 on a
    // "requested" label. v3 needs evidence for both. v4 stops counting a call
    // request after 30 days. Databases seeded earlier keep the old versions as
    // retired.
    await seedPolicySet(tx, {
      orgId: null,
      layer: "statutory",
      version: 4,
      rules: statutoryRules,
    });
  });
}

/** Seeds the second, separate agency. Also used for each visitor's workspace. */
export async function seedAgencyB(db: Executor, orgId: string) {
  await db.transaction(async (tx) => {
    await tx
      .insert(schema.organizations)
      .values({ id: orgId, name: "Agency B" })
      .onConflictDoNothing();
    await seedRep(tx, orgId, "eli", { ...demoReps.ben, name: "Eli" });
    // The person who opted out at Agency A, with no opt-out at Agency B.
    const { name, state, basis, phones } = demoContacts.txOptedOut;
    await seedContact(tx, orgId, "shared", { name, state, basis, phones });
    await seedPolicySet(tx, {
      orgId,
      layer: "agency",
      version: 1,
      rules: [agencyWindowRule],
    });
  });
}

export async function seedDemo(db: Executor) {
  await seedGlobalPolicies(db);
  await seedOrg(db, AGENCY_A_ID);
  await seedAgencyB(db, AGENCY_B_ID);
}
