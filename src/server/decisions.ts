import { and, desc, eq } from "drizzle-orm";

import { contacts, decisions } from "@/db/schema";
import type { Executor } from "@/db/seed";
import { notFound } from "./errors";
import type { Actor } from "./facts";
import type { DecisionsQuery } from "./requests";

/**
 * A stored decision as the API returns it. Snapshots stay in the database. The
 * row keeps the engine's own message, so it can be replayed. Here a pass at a
 * simulated time is reworded, so nobody reads it as clearance to call now.
 */
export function decisionView(row: typeof decisions.$inferSelect) {
  return {
    decisionId: row.id,
    opSeq: row.opSeq,
    outcome: row.outcome,
    attemptId: row.attemptId,
    simulatedTime: row.timeSimulated,
    message:
      row.timeSimulated && row.outcome === "allowed"
        ? "Simulation only: checks pass at the simulated time. This does not authorize a call now."
        : row.message,
    nextCheckAt: row.nextCheckAt?.toISOString() ?? null,
    effectiveAt: row.effectiveAt.toISOString(),
    processedAt: row.processedAt.toISOString(),
    evidence: row.evidence,
    problems: row.problems,
  };
}

/** A contact's decisions, newest first. */
export async function listDecisions(
  db: Executor,
  { orgId }: Actor,
  { contactId, limit }: DecisionsQuery,
) {
  const [contact] = await db
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.orgId, orgId), eq(contacts.id, contactId)));
  if (!contact) throw notFound("Contact");
  const rows = await db
    .select()
    .from(decisions)
    .where(and(eq(decisions.orgId, orgId), eq(decisions.contactId, contactId)))
    .orderBy(desc(decisions.opSeq))
    .limit(limit);
  return rows.map((row) => ({
    ...decisionView(row),
    repId: row.repId,
    phoneNumberId: row.phoneNumberId,
    engineVersion: row.engineVersion,
  }));
}
