import { randomUUID } from "node:crypto";

import { getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { expect } from "vitest";

import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import type { Executor } from "@/db/seed";

export { useTemporaryDatabase } from "./temporary-database";

export async function countRows(tx: Executor) {
  const counts: Record<string, number> = {};
  for (const table of Object.values(schema)) {
    if (is(table, PgTable)) counts[getTableName(table)] = await tx.$count(table);
  }
  return counts;
}

class Rollback extends Error {}

/** Runs against real Postgres, then rolls back so no test data is left. */
export async function rolledBack(run: (tx: Executor) => Promise<void>) {
  await getDb()
    .transaction(async (tx) => {
      await run(tx);
      throw new Rollback();
    })
    .catch((error: unknown) => {
      if (!(error instanceof Rollback)) throw error;
    });
}

/** Expects Postgres to reject a statement. A savepoint keeps `tx` usable. */
export async function expectRejected(
  tx: Executor,
  statement: (tx: Executor) => Promise<unknown>,
  expected: { code: string; constraint?: string; message?: RegExp },
) {
  const error: unknown = await tx.transaction(statement).then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error, "the database accepted the statement").toBeInstanceOf(Error);
  const { code, constraint, message } = (error as Error).cause as {
    code: string;
    constraint?: string;
    message: string;
  };
  expect({ code, constraint }).toEqual({
    code: expected.code,
    constraint: expected.constraint,
  });
  if (expected.message) expect(message).toMatch(expected.message);
}

/** One organization with a rep and two contacts, each with a phone number. */
export async function createTenant(tx: Executor) {
  const orgId = randomUUID();
  const [repId, contactId, phoneId, otherContactId, otherPhoneId] = Array.from(
    { length: 5 },
    () => randomUUID(),
  );
  await tx.insert(schema.organizations).values({ id: orgId, name: "Test org" });
  await tx
    .insert(schema.reps)
    .values({ id: repId, orgId, name: "Test rep", licensesKnown: true });
  await tx.insert(schema.contacts).values(
    [contactId, otherContactId].map((id) => ({
      id,
      orgId,
      name: "Test contact",
      state: "TX",
      solicitationBasis: "cold" as const,
    })),
  );
  await tx.insert(schema.phoneNumbers).values([
    { id: phoneId, orgId, contactId, e164: "+15125550198", tzCandidates: ["America/Chicago"] },
    { id: otherPhoneId, orgId, contactId: otherContactId, e164: "+15125550199", tzCandidates: ["America/Chicago"] },
  ]);
  return { orgId, repId, contactId, phoneId, otherContactId, otherPhoneId };
}

export type Tenant = Awaited<ReturnType<typeof createTenant>>;

const EFFECTIVE_AT = new Date("2026-12-16T16:00:00Z");

export const attemptRow = (t: Tenant, opSeq = 1) => ({
  id: randomUUID(),
  orgId: t.orgId,
  repId: t.repId,
  contactId: t.contactId,
  phoneNumberId: t.phoneId,
  subject: "final_expense" as const,
  callType: "commercial_solicitation",
  opSeq,
  effectiveAt: EFFECTIVE_AT,
});

export const decisionRow = (t: Tenant, opSeq = 1) => ({
  id: randomUUID(),
  orgId: t.orgId,
  repId: t.repId,
  contactId: t.contactId,
  phoneNumberId: t.phoneId,
  opSeq,
  effectiveAt: EFFECTIVE_AT,
  timeSimulated: true,
  outcome: "blocked" as const,
  engineVersion: "test",
  policySnapshot: {},
  inputSnapshot: {},
  evidence: [],
  message: "test",
  problems: [],
  idempotencyKey: randomUUID(),
});

export const ruleRow = (policySetId: string) => ({
  policySetId,
  ruleKey: "TEST-WINDOW",
  kind: "calling_window" as const,
  params: { start: "08:00", end: "21:00" },
  applicability: { states: "*" as const },
  citationLabel: "Agency choice",
});
