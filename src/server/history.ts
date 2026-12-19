import { and, desc, eq, sql } from "drizzle-orm";

import {
  callAttempts,
  contacts,
  decisions,
  phoneNumbers,
  reps,
} from "@/db/schema";
import type { Executor } from "@/db/seed";
import type { Facts, PolicySnapshot } from "@/engine";
import { decisionView } from "./decisions";
import { notFound } from "./errors";
import type { Actor } from "./facts";
import type { HistoryQuery } from "./requests";

/** The organization's decisions, newest first by the server's own clock. */
export async function listHistory(
  db: Executor,
  { orgId }: Actor,
  { outcome, repId, search, before, limit }: HistoryQuery,
) {
  // Escaped, so % and _ are searched for literally.
  const pattern = search && `%${search.replace(/[\\%_]/g, "\\$&")}%`;
  const rows = await db
    .select({
      decision: decisions,
      contact: { name: contacts.name, state: contacts.state },
      phone: { e164: phoneNumbers.e164, tzCandidates: phoneNumbers.tzCandidates },
      rep: reps.name,
      attemptStatus: callAttempts.status,
    })
    .from(decisions)
    .innerJoin(
      contacts,
      and(
        eq(contacts.orgId, decisions.orgId),
        eq(contacts.id, decisions.contactId),
      ),
    )
    .innerJoin(
      phoneNumbers,
      and(
        eq(phoneNumbers.orgId, decisions.orgId),
        eq(phoneNumbers.id, decisions.phoneNumberId),
      ),
    )
    .innerJoin(
      reps,
      and(eq(reps.orgId, decisions.orgId), eq(reps.id, decisions.repId)),
    )
    .leftJoin(
      callAttempts,
      and(
        eq(callAttempts.orgId, decisions.orgId),
        eq(callAttempts.id, decisions.attemptId),
      ),
    )
    .where(
      and(
        eq(decisions.orgId, orgId),
        outcome ? eq(decisions.outcome, outcome) : undefined,
        repId ? eq(decisions.repId, repId) : undefined,
        pattern ? sql`${contacts.name} ilike ${pattern}` : undefined,
        before
          ? sql`(${decisions.processedAt}, ${decisions.id}) < (select d.processed_at, d.id from decisions d where d.org_id = ${orgId} and d.id = ${before})`
          : undefined,
      ),
    )
    .orderBy(desc(decisions.processedAt), desc(decisions.id))
    .limit(limit + 1);

  return {
    decisions: rows.slice(0, limit).map((row) => {
      const input = row.decision.inputSnapshot as { facts: Facts };
      const policy = row.decision.policySnapshot as PolicySnapshot;
      return {
        ...decisionView(row.decision),
        engineVersion: row.decision.engineVersion,
        policies: policy.sets.map(({ layer, version }) => ({ layer, version })),
        subject: input.facts.request.subject,
        contact: row.contact,
        phone: row.phone,
        rep: row.rep,
        attemptStatus: row.attemptStatus,
      };
    }),
    hasMore: rows.length > limit,
  };
}
export type HistoryEntry = Awaited<
  ReturnType<typeof listHistory>
>["decisions"][number];

/** Exactly what was stored for one decision, for technical review. */
export async function decisionSnapshots(
  db: Executor,
  { orgId }: Actor,
  decisionId: string,
) {
  const [row] = await db
    .select({
      inputSnapshot: decisions.inputSnapshot,
      policySnapshot: decisions.policySnapshot,
    })
    .from(decisions)
    .where(and(eq(decisions.orgId, orgId), eq(decisions.id, decisionId)));
  if (!row) throw notFound("Decision");
  return row;
}
