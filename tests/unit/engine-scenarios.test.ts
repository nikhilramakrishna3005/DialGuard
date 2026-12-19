import { describe, expect, it } from "vitest";

import { scenarios } from "@/demo/scenarios";
import { evaluate, type Evidence } from "@/engine";
import { agencyA, evidenceFor, factsFor } from "./support";

// Written by hand from the test matrix in docs/implementation-plan.md, not from
// engine output. `decides` lists every rule that blocks or needs review.
type Expected = {
  decides: string[];
  shows?: [ruleKey: string, evidence: Partial<Evidence>];
};
const expected: Record<string, Expected> = {
  T1: { decides: [], shows: ["OK-HOURS", { applicability: "exempt", exemption: "insurance_license_in_scope", check: "fail" }] },
  T2: { decides: ["OK-HOURS"], shows: ["OK-HOURS", { applicability: "unknown", exemption: "insurance_license_in_scope", check: "fail" }] },
  T3: { decides: [], shows: ["OK-HOURS", { applicability: "unknown", check: "pass", result: "pass" }] },
  T4: { decides: ["OK-HOURS"], shows: ["OK-HOURS", { applicability: "applies", check: "fail" }] },
  T5: { decides: [], shows: ["OK-HOURS", { applicability: "exempt", exemption: "oklahoma_existing_business_relationship" }] },
  T6: { decides: ["FED-HOURS", "AG-WINDOW"], shows: ["OK-HOURS", { applicability: "exempt" }] },
  T7: { decides: ["AG-WINDOW"], shows: ["FED-HOURS", { applicability: "not_applicable", exemption: "requested" }] },
  T8: { decides: ["FL-CONSERVATIVE-HOURS"], shows: ["FL-CONSERVATIVE-HOURS", { layer: "agency", interpretationNote: "Illustrative conservative reading; requires counsel review" }] },
  T9: { decides: [], shows: ["FL-CONSERVATIVE-HOURS", { check: "pass" }] },
  T10: { decides: ["FL-CONSERVATIVE-HOURS"] },
  T11: { decides: ["FL-CONSERVATIVE-FREQ"], shows: ["AG-DAILY", { check: "pass" }] },
  T12: { decides: [], shows: ["FL-CONSERVATIVE-FREQ", { check: "pass" }] },
  T13: { decides: ["OPTOUT-SELLER"] },
  T14: { decides: [], shows: ["OPTOUT-SELLER", { check: "pass" }] },
  T15: { decides: ["FL-DNC"], shows: ["FL-DNC", { applicability: "applies", check: "unknown" }] },
  T16: { decides: [], shows: ["FL-DNC", { applicability: "not_applicable", exemption: "requested", check: "fail" }] },
  T17: { decides: ["FL-CONSERVATIVE-HOURS"], shows: ["FL-CONSERVATIVE-HOURS", { applicability: "applies", check: "unknown" }] },
  T18: { decides: ["FL-DNC"], shows: ["FL-DNC", { applicability: "unknown", check: "unknown" }] },
  T19: { decides: ["AG-SUNDAY"] },
  T20: { decides: ["AG-DAILY"] },
};

describe("plan scenarios", () => {
  it.each(scenarios)("$id is $expected ($deciding)", (scenario) => {
    const result = evaluate(factsFor(scenario), agencyA(), scenario.effectiveAt);
    const { decides, shows } = expected[scenario.id];

    expect(result.problems).toEqual([]);
    expect(result.outcome).toBe(scenario.expected);
    expect(
      result.evidence
        .filter((e) => e.result === "blocked" || e.result === "review")
        .map((e) => e.ruleKey),
    ).toEqual(decides);
    if (shows) expect(evidenceFor(result, shows[0])).toMatchObject(shows[1]);
    // One entry for every active rule, whatever the outcome, plus coverage.
    const rules = result.evidence.filter((e) => e.kind !== "coverage");
    expect(rules).toHaveLength(10);
    expect(result.evidence).toHaveLength(11);
  });
});
