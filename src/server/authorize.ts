import { randomUUID } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";

import { callAttempts, decisions, idempotencyKeys } from "@/db/schema";
import type { Executor } from "@/db/seed";
import { evaluate } from "@/engine";
import { decisionView } from "./decisions";
import { ServiceError } from "./errors";
import { type Actor, loadFacts, loadPolicies, lockContact } from "./facts";
import { type DialRequest, requestHash } from "./requests";
import { nextOperation, writeTransaction } from "./transaction";

/**
 * The only authoritative answer to "may this call be made?". Dialing itself is
 * simulated: an allowed decision reserves an attempt and calls nobody.
 *
 * Locks are always taken in the same order, idempotency key then contact, and
 * opt-outs take only the contact lock, so these operations can't deadlock.
 */
export function authorize(
  db: Executor,
  actor: Actor,
  request: DialRequest,
  idempotencyKey: string,
) {
  const { orgId, repId } = actor;
  const { contactId, phoneNumberId } = request;
  const hash = requestHash(repId, request);

  return writeTransaction(db, async (tx) => {
    // The contact lock alone isn't enough: one key can arrive with two
    // different contacts. A hash collision only makes two requests take turns.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`${orgId}:${idempotencyKey}`}, 0))`,
    );
    const [earlier] = await tx
      .select({ hash: idempotencyKeys.requestHash, decision: decisions })
      .from(idempotencyKeys)
      .innerJoin(
        decisions,
        and(
          eq(decisions.orgId, idempotencyKeys.orgId),
          eq(decisions.id, idempotencyKeys.decisionId),
        ),
      )
      .where(
        and(
          eq(idempotencyKeys.orgId, orgId),
          eq(idempotencyKeys.key, idempotencyKey),
        ),
      );
    if (earlier) {
      if (earlier.hash !== hash) {
        throw new ServiceError(
          422,
          "idempotency_key_reuse",
          "This Idempotency-Key was already used for a different request",
        );
      }
      return { ...decisionView(earlier.decision), replayed: true };
    }

    await lockContact(tx, orgId, contactId);
    const facts = await loadFacts(tx, actor, request);
    const policySnapshot = await loadPolicies(tx, orgId);
    const { opSeq, processedAt } = await nextOperation(tx, orgId, contactId);
    const effectiveAt = request.effectiveAt ?? processedAt.toISOString();
    const evaluation = evaluate(facts, policySnapshot, effectiveAt);

    const shared = {
      orgId,
      repId,
      contactId,
      phoneNumberId,
      opSeq,
      effectiveAt: new Date(effectiveAt),
      processedAt,
    };
    let attemptId: string | null = null;
    if (evaluation.outcome === "allowed") {
      attemptId = randomUUID();
      await tx.insert(callAttempts).values({
        ...shared,
        id: attemptId,
        subject: request.subject,
        callType: request.callType,
        productLine: request.productLine,
      });
    }
    const [decision] = await tx
      .insert(decisions)
      .values({
        ...shared,
        timeSimulated: request.effectiveAt !== null,
        outcome: evaluation.outcome,
        engineVersion: evaluation.engineVersion,
        policySnapshot,
        inputSnapshot: { effectiveAt, facts },
        evidence: evaluation.evidence,
        message: evaluation.message,
        nextCheckAt: evaluation.nextCheckAt
          ? new Date(evaluation.nextCheckAt)
          : null,
        problems: evaluation.problems,
        attemptId,
        idempotencyKey,
      })
      .returning();
    await tx.insert(idempotencyKeys).values({
      orgId,
      key: idempotencyKey,
      requestHash: hash,
      decisionId: decision.id,
    });
    return { ...decisionView(decision), replayed: false };
  });
}
