import { runCheck, nextPassingTime } from "./checks";
import { COVERAGE_KEY, coverageEvidence } from "./coverage";
import { type Context, exemptions } from "./exemptions";
import { blockedMessage, PROBLEM_MESSAGE, reviewMessage } from "./messages";
import { isValidZone, toIso, toMillis } from "./time";
import {
  type ApplicabilityResult,
  type CheckResult,
  type Evaluation,
  type Evidence,
  type Facts,
  factsSchema,
  instantSchema,
  type Layer,
  type PolicySnapshot,
  policySetSchema,
  type Rule,
  ruleSchema,
} from "./types";

export const ENGINE_VERSION = "0.1.0";

const LAYERS: Layer[] = ["mandatory", "statutory", "agency"];

type LoadedRule = {
  rule: Rule;
  layer: Layer;
  policySetId: string;
  policyVersion: number;
};

/**
 * Decides one call. Pure: no database, network or clock, and the same inputs
 * always give the same output. Invalid input never throws and is never allowed;
 * it is listed in `problems` and needs review.
 */
export function evaluate(
  facts: Facts,
  policySnapshot: PolicySnapshot,
  effectiveAt: string,
): Evaluation {
  const parsedFacts = factsSchema.safeParse(facts);
  const parsedAt = instantSchema.safeParse(effectiveAt);
  const problems: string[] = [];
  if (!parsedFacts.success) {
    for (const issue of parsedFacts.error.issues) {
      problems.push(`Invalid call facts: ${issue.path.join(".") || "facts"}`);
    }
  }
  if (!parsedAt.success) problems.push("Invalid effectiveAt");
  if (!parsedFacts.success || !parsedAt.success) {
    return {
      engineVersion: ENGINE_VERSION,
      effectiveAt: String(effectiveAt),
      outcome: "review_required",
      message: PROBLEM_MESSAGE,
      nextCheckAt: null,
      evidence: [],
      problems,
    };
  }

  const { tzCandidates } = parsedFacts.data.phone;
  const zonesValid = tzCandidates.every(isValidZone);
  if (!zonesValid) problems.push("Invalid timezone candidate");
  const context: Context = {
    facts: parsedFacts.data,
    at: toMillis(effectiveAt),
    zones: zonesValid ? [...new Set(tzCandidates)] : [],
  };

  if (context.facts.contact.orgId !== context.facts.orgId) {
    problems.push("The contact belongs to another organization");
  }

  const loaded = loadRules(policySnapshot, context.facts.orgId, problems);
  const entries = loaded.map((entry) => ({
    entry,
    evidence: evaluateRule(entry, context),
  }));
  const coverage = coverageEvidence(context.facts.contact.state);
  const evidence = [coverage, ...entries.map((e) => e.evidence)];

  const blocked = evidence.find((e) => e.result === "blocked");
  const review = evidence.find((e) => e.result === "review");
  const base = { engineVersion: ENGINE_VERSION, effectiveAt, evidence, problems };

  if (!blocked && !review && problems.length === 0) {
    return {
      ...base,
      outcome: "allowed",
      message: "Ready to dial: every check passed.",
      nextCheckAt: null,
    };
  }
  return {
    ...base,
    outcome: blocked ? "blocked" : "review_required",
    message: blocked
      ? blockedMessage(blocked, context)
      : problems.length > 0 || !review
        ? PROBLEM_MESSAGE
        : reviewMessage(review),
    // Waiting can't resolve an unsupported state.
    nextCheckAt:
      problems.length > 0 || coverage.result !== "pass"
        ? null
        : nextCheck(entries, context),
  };
}

/** Validates the snapshot. Anything wrong is reported, never skipped quietly. */
function loadRules(
  snapshot: PolicySnapshot,
  orgId: string,
  problems: string[],
): LoadedRule[] {
  const rawSets: unknown = (snapshot as PolicySnapshot | null | undefined)?.sets;
  if (!Array.isArray(rawSets)) {
    problems.push("Invalid policy snapshot");
    return [];
  }

  const loaded: LoadedRule[] = [];
  const layers: Layer[] = [];
  for (const raw of rawSets) {
    const parsed = policySetSchema.safeParse(raw);
    if (!parsed.success) {
      problems.push("Malformed policy set");
      continue;
    }
    const set = parsed.data;
    const name = `${set.layer} v${set.version}`;
    layers.push(set.layer);
    if (set.orgId !== (set.layer === "agency" ? orgId : null)) {
      problems.push(`Policy set ${name} belongs to the wrong organization`);
    }
    for (const rawRule of set.rules) {
      const rule = ruleSchema.safeParse(rawRule);
      if (!rule.success) {
        const key = (rawRule as { ruleKey?: unknown } | null)?.ruleKey;
        const fields = rule.error.issues.map((i) => i.path.join(".") || "rule");
        problems.push(
          `Malformed rule ${typeof key === "string" ? key : "(no key)"} in ${name}: ${[...new Set(fields)].join(", ")}`,
        );
        continue;
      }
      loaded.push({
        rule: rule.data,
        layer: set.layer,
        policySetId: set.id,
        policyVersion: set.version,
      });
    }
  }

  for (const layer of LAYERS) {
    const count = layers.filter((l) => l === layer).length;
    if (count === 0) problems.push(`Missing ${layer} policy set`);
    if (count > 1) problems.push(`More than one ${layer} policy set`);
  }
  if (
    !loaded.some((l) => l.layer === "mandatory" && l.rule.kind === "opt_out")
  ) {
    problems.push("Missing mandatory opt-out rule");
  }
  for (const { rule, layer } of loaded) {
    const { states, ...conditions } = rule.applicability;
    const unconditional =
      states === "*" && Object.values(conditions).every((c) => c === undefined);
    if (rule.kind === "opt_out" && !(layer === "mandatory" && unconditional)) {
      problems.push(
        `Opt-out rule ${rule.ruleKey} must be mandatory and unconditional`,
      );
    }
  }
  const keys = [COVERAGE_KEY, ...loaded.map((l) => l.rule.ruleKey)];
  for (const key of new Set(keys.filter((k, i) => keys.indexOf(k) !== i))) {
    problems.push(`Duplicate rule key ${key}`);
  }

  // Fixed order, so evidence doesn't depend on how rows were loaded.
  return loaded.sort(
    (a, b) =>
      LAYERS.indexOf(a.layer) - LAYERS.indexOf(b.layer) ||
      compare(a.rule.ruleKey, b.rule.ruleKey) ||
      compare(a.rule.kind, b.rule.kind) ||
      compare(a.policySetId, b.policySetId),
  );
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

type RuleApplicability = Pick<
  Evidence,
  "applicability" | "applicabilityDetail" | "exemption"
>;

function applicabilityOf(rule: Rule, context: Context): RuleApplicability {
  if (rule.kind === "opt_out") {
    return {
      applicability: "applies",
      applicabilityDetail: "Always applies; no exemption can remove it",
      exemption: null,
    };
  }
  const { states, excludeBases, exemptions: names } = rule.applicability;
  const { state, solicitationBasis } = context.facts.contact;
  // callTypes needs no test here: facts are limited to the one supported type.
  if (states !== "*" && !states.includes(state)) {
    return {
      applicability: "not_applicable",
      applicabilityDetail: `Covers ${states.join(", ")}; the contact is in ${state}`,
      exemption: null,
    };
  }

  let uncertain: RuleApplicability | null = null;
  if (excludeBases?.includes("requested")) {
    if (solicitationBasis === "requested") {
      return {
        applicability: "not_applicable",
        applicabilityDetail: "The contact requested the call",
        exemption: "requested",
      };
    }
    if (solicitationBasis === "unknown") {
      uncertain = {
        applicability: "unknown",
        applicabilityDetail: "It is not known whether the call was requested",
        exemption: "requested",
      };
    }
  }
  for (const name of names ?? []) {
    const { answer, detail } = exemptions[name](context);
    if (answer === "yes") {
      return {
        applicability: "exempt",
        applicabilityDetail: detail,
        exemption: name,
      };
    }
    if (answer === "unknown") {
      uncertain ??= {
        applicability: "unknown",
        applicabilityDetail: detail,
        exemption: name,
      };
    }
  }
  return (
    uncertain ?? {
      applicability: "applies",
      applicabilityDetail: names ? "No exemption applies" : "Applies",
      exemption: null,
    }
  );
}

/** The plan's applicability-by-check truth table. */
function combine(
  applicability: ApplicabilityResult,
  check: CheckResult,
): Evidence["result"] {
  if (applicability === "exempt" || applicability === "not_applicable") {
    return "ignored";
  }
  if (check === "pass") return "pass";
  return applicability === "applies" && check === "fail" ? "blocked" : "review";
}

function evaluateRule(
  { rule, layer, policySetId, policyVersion }: LoadedRule,
  context: Context,
): Evidence {
  const applicability = applicabilityOf(rule, context);
  const { check, detail } = runCheck(rule, context, context.at);
  return {
    ruleKey: rule.ruleKey,
    ruleGroup: rule.ruleGroup,
    kind: rule.kind,
    layer,
    policySetId,
    policyVersion,
    ...applicability,
    check,
    detail,
    result: combine(applicability.applicability, check),
    citation: { label: rule.citationLabel, url: rule.citationUrl },
    interpretationNote: rule.interpretationNote,
  };
}

/**
 * Waits for every time-based rule that isn't ignored, including ones passing
 * now. Otherwise a Sunday block would suggest midnight on Monday, when the
 * calling window is closed.
 */
function nextCheck(
  entries: { entry: LoadedRule; evidence: Evidence }[],
  context: Context,
): string | null {
  const isTimeBased = (kind: Evidence["kind"]) =>
    kind !== "opt_out" && kind !== "state_dnc";
  const relevant = entries.filter((e) => e.evidence.result !== "ignored");
  if (
    relevant.some(
      ({ evidence }) =>
        evidence.result !== "pass" && !isTimeBased(evidence.kind),
    )
  ) {
    return null;
  }
  const next = nextPassingTime(
    relevant.map((e) => e.entry.rule).filter((rule) => isTimeBased(rule.kind)),
    context,
  );
  return next === null ? null : toIso(next);
}
