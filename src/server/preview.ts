import { sql } from "drizzle-orm";

import type { Executor } from "@/db/seed";
import { evaluate } from "@/engine";
import { type Actor, loadFacts, loadPolicies } from "./facts";
import type { DialRequest } from "./requests";
import { databaseTime } from "./transaction";

/**
 * An estimate without locks or writes. The transaction is read-only, so
 * Postgres itself would reject a write. It never authorizes a call.
 */
export function preview(db: Executor, actor: Actor, request: DialRequest) {
  return db.transaction(
    async (tx) => {
      const facts = await loadFacts(tx, actor, request);
      const policies = await loadPolicies(tx, actor.orgId);
      const [{ now }] = await tx
        .select({ now: databaseTime })
        .from(sql`(select 1) as one`);
      const effectiveAt = request.effectiveAt ?? now.toISOString();
      const { outcome, message, nextCheckAt, evidence, problems } = evaluate(
        facts,
        policies,
        effectiveAt,
      );
      return {
        authoritative: false as const,
        simulatedTime: request.effectiveAt !== null,
        outcome,
        message:
          outcome !== "allowed"
            ? message
            : request.effectiveAt === null
              ? "Checks pass for now. Authorize the call before dialing."
              : "Simulation only: checks pass at the simulated time. This does not authorize a call.",
        nextCheckAt,
        effectiveAt,
        evidence,
        problems,
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
