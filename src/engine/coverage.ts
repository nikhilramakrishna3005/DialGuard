import type { Evidence } from "./types";

export const COVERAGE_KEY = "COVERAGE";

/** States with modeled state rules. The rules themselves are policy data. */
const MODELED = ["OK", "FL"];
/** Checked against federal and agency rules only, for demonstration. */
const LIMITED = ["TX"];

const LIMITS =
  "Illustrative rules only. Not complete coverage of federal or state law";

/**
 * Says how much of the contact's state is modeled. An unsupported state always
 * needs review, unless a rule blocks the call.
 */
export function coverageEvidence(state: string): Evidence {
  const supported = MODELED.includes(state) || LIMITED.includes(state);
  return {
    ruleKey: COVERAGE_KEY,
    ruleGroup: null,
    kind: "coverage",
    layer: null,
    policySetId: null,
    policyVersion: null,
    applicability: "applies",
    applicabilityDetail: "Applies to every call",
    exemption: null,
    check: supported ? "pass" : "unknown",
    detail: MODELED.includes(state)
      ? `Selected ${state} state rules are modeled`
      : LIMITED.includes(state)
        ? `Limited coverage: only federal and agency rules were checked. ${state} state law was not evaluated`
        : `Unsupported state: ${state} state law is not modeled and was not evaluated`,
    result: supported ? "pass" : "review",
    citation: { label: "Prototype coverage", url: null },
    interpretationNote: LIMITS,
  };
}
