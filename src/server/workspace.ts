import { and, asc, desc, eq, gt, sql } from "drizzle-orm";

import {
  callAttempts,
  callRequests,
  contacts,
  decisions,
  demoWorkspaces,
  optOuts,
  phoneNumbers,
  repLicenses,
  reps,
} from "@/db/schema";
import type { Executor } from "@/db/seed";
import { notFound, sessionRequired } from "./errors";
import type { Actor } from "./facts";

// Read-only views for the product UI. Nothing here decides anything.

/**
 * The reps a visitor can act as, all from their own workspace. The second
 * agency is listed apart: the screens don't use it, but API calls can, to show
 * that agencies stay separate.
 */
export async function listDemoReps(db: Executor, workspaceId: string) {
  const [workspace] = await db
    .select()
    .from(demoWorkspaces)
    .where(
      and(
        eq(demoWorkspaces.id, workspaceId),
        gt(demoWorkspaces.expiresAt, sql`now()`),
      ),
    );
  if (!workspace) throw sessionRequired();
  return {
    reps: await listReps(db, workspace.agencyAId),
    otherAgencyReps: await listReps(db, workspace.agencyBId),
  };
}

async function listReps(db: Executor, orgId: string) {
  const rows = await db
    .select()
    .from(reps)
    .where(eq(reps.orgId, orgId))
    .orderBy(asc(reps.name));
  const licenses = await db
    .select()
    .from(repLicenses)
    .where(eq(repLicenses.orgId, orgId))
    .orderBy(asc(repLicenses.state));
  return rows.map(({ id, name, licensesKnown }) => ({
    id,
    name,
    licensesKnown,
    licenses: licenses
      .filter((license) => license.repId === id)
      .map(({ state, lines, status, expiresOn }) => ({
        state,
        lines,
        status,
        expiresOn,
      })),
  }));
}
export type DemoRep = Awaited<ReturnType<typeof listReps>>[number];

/** Every prospect in the rep's organization, by name. */
export async function listContacts(db: Executor, { orgId }: Actor) {
  const people = await db
    .select({ id: contacts.id, name: contacts.name, state: contacts.state })
    .from(contacts)
    .where(eq(contacts.orgId, orgId))
    .orderBy(asc(contacts.name), asc(contacts.id));
  const numbers = await db
    .select()
    .from(phoneNumbers)
    .where(eq(phoneNumbers.orgId, orgId))
    .orderBy(asc(phoneNumbers.e164));
  const refusals = await db
    .select({
      contactId: optOuts.contactId,
      scope: optOuts.scope,
      phoneNumberId: optOuts.phoneNumberId,
      recordedBy: reps.name,
      processedAt: optOuts.processedAt,
    })
    .from(optOuts)
    .innerJoin(
      reps,
      and(eq(reps.orgId, optOuts.orgId), eq(reps.id, optOuts.recordedByRepId)),
    )
    .where(eq(optOuts.orgId, orgId))
    .orderBy(asc(optOuts.opSeq));
  return people.map((person) => ({
    ...person,
    phones: numbers
      .filter((phone) => phone.contactId === person.id)
      .map(({ id, e164, tzCandidates }) => ({ id, e164, tzCandidates })),
    optOuts: refusals
      .filter((optOut) => optOut.contactId === person.id)
      .map(({ scope, phoneNumberId, recordedBy, processedAt }) => ({
        scope,
        phoneNumberId,
        recordedBy,
        processedAt: processedAt.toISOString(),
      })),
  }));
}
export type ContactSummary = Awaited<ReturnType<typeof listContacts>>[number];

/** Newest attempts by the time they count from, plus recorded call requests. */
export async function contactActivity(
  db: Executor,
  { orgId }: Actor,
  contactId: string,
) {
  const [contact] = await db
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.orgId, orgId), eq(contacts.id, contactId)));
  if (!contact) throw notFound("Contact");
  const attempts = await db
    .select({
      id: callAttempts.id,
      phoneNumberId: callAttempts.phoneNumberId,
      rep: reps.name,
      subject: callAttempts.subject,
      status: callAttempts.status,
      effectiveAt: callAttempts.effectiveAt,
      // Null for seeded history, which has no decision.
      simulatedTime: decisions.timeSimulated,
    })
    .from(callAttempts)
    .innerJoin(
      reps,
      and(eq(reps.orgId, callAttempts.orgId), eq(reps.id, callAttempts.repId)),
    )
    .leftJoin(
      decisions,
      and(
        eq(decisions.orgId, callAttempts.orgId),
        eq(decisions.attemptId, callAttempts.id),
      ),
    )
    .where(
      and(eq(callAttempts.orgId, orgId), eq(callAttempts.contactId, contactId)),
    )
    .orderBy(desc(callAttempts.effectiveAt), desc(callAttempts.opSeq))
    .limit(50);
  const requests = await db
    .select()
    .from(callRequests)
    .where(
      and(eq(callRequests.orgId, orgId), eq(callRequests.contactId, contactId)),
    )
    .orderBy(desc(callRequests.requestedAt));
  return {
    attempts: attempts.map((attempt) => ({
      ...attempt,
      effectiveAt: attempt.effectiveAt.toISOString(),
    })),
    callRequests: requests.map(({ phoneNumberId, requestedAt, source }) => ({
      phoneNumberId,
      requestedAt: requestedAt.toISOString(),
      source,
    })),
  };
}
export type ContactActivity = Awaited<ReturnType<typeof contactActivity>>;
