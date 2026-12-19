import { and, eq, isNull, or } from "drizzle-orm";
import { afterAll, expect, it } from "vitest";

import { getDb } from "@/db/client";
import { policyRules, policySets } from "@/db/schema";
import { AGENCY_A_ID, type Executor, seedDemo } from "@/db/seed";
import { scenarios } from "@/demo/scenarios";
import { evaluate, type PolicySnapshot } from "@/engine";
import { factsFor } from "../unit/support";
import { rolledBack } from "./helpers";

afterAll(() => getDb().$client.end());

async function activePolicies(tx: Executor, orgId: string): Promise<PolicySnapshot> {
  const sets = await tx
    .select()
    .from(policySets)
    .where(
      and(
        eq(policySets.status, "active"),
        or(isNull(policySets.orgId), eq(policySets.orgId, orgId)),
      ),
    );
  return {
    sets: await Promise.all(
      sets.map(async (set) => ({
        ...set,
        rules: await tx.select().from(policyRules).where(eq(policyRules.policySetId, set.id)),
      })),
    ),
  };
}

it("gives the planned outcome for T1 to T20 with policies read from Postgres", () =>
  rolledBack(async (tx) => {
    await seedDemo(tx);
    const policies = await activePolicies(tx, AGENCY_A_ID);
    expect(policies.sets.map((s) => `${s.layer} v${s.version}`).sort()).toEqual([
      "agency v2",
      "mandatory v1",
      "statutory v4",
    ]);
    for (const scenario of scenarios) {
      const result = evaluate(factsFor(scenario, AGENCY_A_ID), policies, scenario.effectiveAt);
      expect([scenario.id, result.outcome, result.problems]).toEqual([
        scenario.id,
        scenario.expected,
        [],
      ]);
    }
  }));
