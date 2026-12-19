import { and, asc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";

import * as schema from "@/db/schema";
import type { Executor } from "@/db/seed";
import type { Facts, PolicySnapshot } from "@/engine";
import { notFound, sessionRequired } from "./errors";
import type { DialRequest } from "./requests";

/** Who is acting. The organization always comes from the rep's own row. */
export type Actor = { repId: string; orgId: string };

/**
 * Finds a rep inside the visitor's own workspace. A rep from any other
 * workspace gets the same answer as one that doesn't exist.
 */
export async function resolveActor(
  db: Executor,
  workspaceId: string,
  repId: string,
): Promise<Actor> {
  const { demoWorkspaces: workspaces, reps } = schema;
  const [row] = await db
    .select({ repId: reps.id, orgId: reps.orgId })
    .from(workspaces)
    .leftJoin(
      reps,
      and(
        eq(reps.id, repId),
        or(
          eq(reps.orgId, workspaces.agencyAId),
          eq(reps.orgId, workspaces.agencyBId),
        ),
      ),
    )
    .where(
      and(eq(workspaces.id, workspaceId), gt(workspaces.expiresAt, sql`now()`)),
    );
  if (!row) throw sessionRequired();
  if (!row.repId || !row.orgId) throw notFound("Representative");
  return { repId: row.repId, orgId: row.orgId };
}

/**
 * Takes the contact's row lock. Every write for a person goes through this row,
 * so authorizations and opt-outs run one at a time, whichever rep or number is
 * used. Read anything the decision depends on only after this returns.
 */
export async function lockContact(tx: Executor, orgId: string, contactId: string) {
  const [contact] = await tx
    .select({ id: schema.contacts.id })
    .from(schema.contacts)
    .where(
      and(eq(schema.contacts.orgId, orgId), eq(schema.contacts.id, contactId)),
    )
    .for("update");
  if (!contact) throw notFound("Contact");
}

export async function findPhone(
  tx: Executor,
  orgId: string,
  contactId: string,
  phoneNumberId: string,
) {
  const [phone] = await tx
    .select()
    .from(schema.phoneNumbers)
    .where(
      and(
        eq(schema.phoneNumbers.orgId, orgId),
        eq(schema.phoneNumbers.contactId, contactId),
        eq(schema.phoneNumbers.id, phoneNumberId),
      ),
    );
  if (!phone) throw notFound("Phone number");
  return phone;
}

const iso = (date: Date | null) => date?.toISOString() ?? null;

/** Everything the engine needs, read within one tenant. */
export async function loadFacts(
  tx: Executor,
  { orgId, repId }: Actor,
  request: DialRequest,
): Promise<Facts> {
  const { contactId, phoneNumberId } = request;
  const [rep] = await tx
    .select()
    .from(schema.reps)
    .where(and(eq(schema.reps.orgId, orgId), eq(schema.reps.id, repId)));
  if (!rep) throw notFound("Representative");
  const [contact] = await tx
    .select()
    .from(schema.contacts)
    .where(
      and(eq(schema.contacts.orgId, orgId), eq(schema.contacts.id, contactId)),
    );
  if (!contact) throw notFound("Contact");
  const phone = await findPhone(tx, orgId, contactId, phoneNumberId);

  const licenses = await tx
    .select()
    .from(schema.repLicenses)
    .where(
      and(
        eq(schema.repLicenses.orgId, orgId),
        eq(schema.repLicenses.repId, repId),
      ),
    )
    .orderBy(asc(schema.repLicenses.state));
  const callRequests = await tx
    .select()
    .from(schema.callRequests)
    .where(
      and(
        eq(schema.callRequests.orgId, orgId),
        eq(schema.callRequests.contactId, contactId),
      ),
    )
    .orderBy(asc(schema.callRequests.requestedAt), asc(schema.callRequests.id));
  const optOuts = await tx
    .select()
    .from(schema.optOuts)
    .where(
      and(
        eq(schema.optOuts.orgId, orgId),
        eq(schema.optOuts.contactId, contactId),
      ),
    )
    .orderBy(asc(schema.optOuts.opSeq));
  const attempts = await tx
    .select()
    .from(schema.callAttempts)
    .where(
      and(
        eq(schema.callAttempts.orgId, orgId),
        eq(schema.callAttempts.contactId, contactId),
      ),
    )
    .orderBy(asc(schema.callAttempts.opSeq));

  return {
    orgId,
    request: {
      subject: request.subject,
      callType: request.callType,
      productLine: request.productLine,
    },
    rep: {
      id: rep.id,
      licensesKnown: rep.licensesKnown,
      licenses: licenses.map(({ state, lines, status, expiresOn }) => ({
        state,
        lines,
        status,
        expiresOn,
      })),
    },
    contact: {
      id: contact.id,
      orgId: contact.orgId,
      state: contact.state,
      solicitationBasis: contact.solicitationBasis,
      lastPurchaseAt: iso(contact.lastPurchaseAt),
      lastInquiryAt: iso(contact.lastInquiryAt),
      relationshipTerminatedAt: iso(contact.relationshipTerminatedAt),
    },
    phone: {
      id: phone.id,
      tzCandidates: phone.tzCandidates,
      onStateDnc: phone.onStateDnc,
    },
    callRequests: callRequests.map((row) => ({
      orgId: row.orgId,
      contactId: row.contactId,
      phoneNumberId: row.phoneNumberId,
      requestedAt: row.requestedAt.toISOString(),
      source: row.source,
    })),
    // The table's check constraint ties the scope to the number.
    optOuts: optOuts.map(({ phoneNumberId: number }) =>
      number === null
        ? { scope: "contact" }
        : { scope: "number", phoneNumberId: number },
    ),
    attempts: attempts.map((attempt) => ({
      phoneNumberId: attempt.phoneNumberId,
      subject: attempt.subject,
      effectiveAt: attempt.effectiveAt.toISOString(),
    })),
  };
}

/** The active global sets and this tenant's own, with every rule. */
export async function loadPolicies(
  tx: Executor,
  orgId: string,
): Promise<PolicySnapshot> {
  const sets = await tx
    .select()
    .from(schema.policySets)
    .where(
      and(
        eq(schema.policySets.status, "active"),
        or(isNull(schema.policySets.orgId), eq(schema.policySets.orgId, orgId)),
      ),
    )
    .orderBy(asc(schema.policySets.layer));
  if (sets.length === 0) return { sets: [] };
  // Rules of an activated set can't change, so a second query is safe.
  const rules = await tx
    .select()
    .from(schema.policyRules)
    .where(
      inArray(
        schema.policyRules.policySetId,
        sets.map((set) => set.id),
      ),
    )
    .orderBy(asc(schema.policyRules.ruleKey));
  return {
    sets: sets.map((set) => ({
      id: set.id,
      orgId: set.orgId,
      layer: set.layer,
      version: set.version,
      rules: rules
        .filter((rule) => rule.policySetId === set.id)
        .map((rule) => ({
          ruleKey: rule.ruleKey,
          ruleGroup: rule.ruleGroup,
          kind: rule.kind,
          params: rule.params,
          applicability: rule.applicability,
          interpretationNote: rule.interpretationNote,
          citationLabel: rule.citationLabel,
          citationUrl: rule.citationUrl,
        })),
    })),
  };
}
