import type { Evidence, Outcome } from "@/engine";
import { stateName } from "./format";

// Plain words for a result the engine already decided. Nothing here changes or
// predicts an outcome.

export const HEADLINES: Record<Outcome, string> = {
  allowed: "Checks passed",
  blocked: "Don’t call",
  review_required: "Needs review",
};

const ZONES: Record<string, string> = {
  "America/Chicago": "Central",
  "America/New_York": "Eastern",
};

/** Rewrites the engine's wording for people: "20:30:00" is "8:30 PM". */
export const plain = (text: string) =>
  text
    .replace(/window (\d\d:\d\d)–(\d\d:\d\d)/g, (_, from: string, to: string) => `allowed ${clock(from)} to ${clock(to)}`)
    .replace(/\b(\d\d:\d\d:\d\d) in /g, (_, time: string) => `${clock(time)} in `)
    .replace(/America\/\w+/g, (zone) => (ZONES[zone] ? `${ZONES[zone]} time` : zone))
    .replace(/\b(OK|FL|TX)\b/g, (code) => stateName(code));

const clock = (value: string) => {
  const seconds = value.split(":")[2];
  const text = formatClock(minutes(value));
  return seconds && seconds !== "00" ? text.replace(/(:\d\d)? (AM|PM)$/, (_, m: string | undefined, half: string) => `${m ?? ":00"}:${seconds} ${half}`) : text;
};

/**
 * The engine's sentence, without the prefix that repeats the headline. A pass
 * always gets the same wording, so it can't be read as clearance to call.
 */
export function explanation(outcome: Outcome, message: string): string {
  if (outcome === "allowed") {
    return "Nothing we check stops this call at this time. That isn’t legal clearance to make it.";
  }
  const text = message.replace(/^(Do not dial|Check needed): /, "").replace(/'/g, "’");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const CHECK_NAMES: Record<string, string> = {
  COVERAGE: "State coverage",
  "OPTOUT-SELLER": "Opt-outs",
  "FED-HOURS": "Federal calling hours",
  "OK-HOURS": "Oklahoma calling hours",
  "OK-FREQ": "Oklahoma call limit",
  "FL-DNC": "Florida do-not-call list",
  "FL-CONSERVATIVE-HOURS": "Florida calling hours",
  "FL-CONSERVATIVE-FREQ": "Florida call limit",
  "AG-WINDOW": "Agency calling hours",
  "AG-DAILY": "Agency daily limit",
  "AG-SUNDAY": "No Sunday calls",
};
export const checkName = (evidence: Evidence) =>
  CHECK_NAMES[evidence.ruleKey] ?? evidence.ruleKey;

export type CheckStatus = "Blocked" | "Needs review" | "Exempt" | "Limited" | "Passed" | "Doesn’t apply";

export function checkStatus(evidence: Evidence): CheckStatus {
  if (evidence.result === "blocked") return "Blocked";
  if (evidence.result === "review") return "Needs review";
  if (evidence.result === "ignored") {
    return evidence.exemption ? "Exempt" : "Doesn’t apply";
  }
  return isLimited(evidence) ? "Limited" : "Passed";
}

const isLimited = (evidence: Evidence) =>
  evidence.kind === "coverage" && evidence.detail.startsWith("Limited coverage");

/** True when the contact's state has no state rules in the prototype. */
export const hasLimitedCoverage = (evidence: Evidence[]) => evidence.some(isLimited);

const ORDER: CheckStatus[] = ["Blocked", "Needs review", "Exempt", "Limited", "Passed", "Doesn’t apply"];

/** What matters most first. */
export const sortChecks = (evidence: Evidence[]) =>
  [...evidence].sort(
    (a, b) => ORDER.indexOf(checkStatus(a)) - ORDER.indexOf(checkStatus(b)),
  );

/** Exemptions that changed something: the check itself would not have passed. */
export const decisiveExemptions = (evidence: Evidence[]) =>
  evidence.filter((e) => checkStatus(e) === "Exempt" && e.check !== "pass");

/** Such as "Oklahoma calling hours don’t apply: active Oklahoma license covers life." */
export function exemptionNote(exempt: Evidence): string {
  const reason = plain(exempt.applicabilityDetail);
  const name = checkName(exempt);
  return `${name} ${name.endsWith("s") ? "don’t" : "doesn’t"} apply: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}.`;
}

/** What the rep can do now. Time-based advice uses nextCheckAt instead. */
export function nextStep(outcome: Outcome, evidence: Evidence[]): string | null {
  if (outcome === "allowed") return null;
  const deciding = evidence.find(
    (e) => e.result === (outcome === "blocked" ? "blocked" : "review"),
  );
  if (!deciding) return "Ask an administrator to check the policy setup.";
  if (outcome === "blocked") {
    switch (deciding.kind) {
      case "opt_out":
        return "Move on to another prospect. This can’t be overridden.";
      case "state_dnc":
        return "Move on to another prospect.";
      default:
        return null;
    }
  }
  if (deciding.kind === "coverage") return "Ask your manager. DialGuard doesn’t cover this state.";
  if (deciding.check === "unknown") {
    return deciding.kind === "state_dnc"
      ? "Ask your manager to check the state do-not-call list."
      : "Confirm where this prospect is before calling.";
  }
  switch (deciding.exemption) {
    case "insurance_license_in_scope":
      return "Ask your manager to confirm the license, or use a rep licensed in this state.";
    case "requested":
      return "Ask your manager to confirm the call request.";
    default:
      return "Ask your manager to confirm the past purchase or inquiry.";
  }
}

export type HoursView = {
  /** Minutes after local midnight. */
  opens: number;
  closes: number;
  now: number[];
  /** The configured rules that set these hours, such as "Federal calling hours". */
  setBy: string[];
  /** True when a rule here may be exempt, but that couldn't be confirmed. */
  unconfirmed: boolean;
};

const minutes = (clock: string) => {
  const [h, m, s = 0] = clock.split(":").map(Number);
  return h * 60 + m + s / 60;
};

/**
 * The configured hours for this call, read from the engine's evidence, and the
 * rules they come from. When several rules apply, the narrowest hours win.
 */
export function callingHours(evidence: Evidence[]): HoursView | null {
  const windows = evidence
    .filter((e) => e.kind === "calling_window" && e.result !== "ignored")
    .flatMap((rule) =>
      [...rule.detail.matchAll(/(\d\d:\d\d:\d\d) in \S+, window (\d\d:\d\d)–(\d\d:\d\d)/g)].map(
        ([, now, from, to]) => ({ rule, now: minutes(now), opens: minutes(from), closes: minutes(to) }),
      ),
    );
  if (windows.length === 0) return null;
  const opens = Math.max(...windows.map((w) => w.opens));
  const closes = Math.min(...windows.map((w) => w.closes));
  // Prefer rules that set both ends. Otherwise two rules each set one.
  const both = windows.filter((w) => w.opens === opens && w.closes === closes);
  const deciding = both.length > 0 ? both : windows.filter((w) => w.opens === opens || w.closes === closes);
  return {
    opens,
    closes,
    now: [...new Set(windows.map((w) => w.now))],
    setBy: [...new Set(deciding.map((w) => checkName(w.rule)))],
    unconfirmed: deciding.some((w) => w.rule.applicability === "unknown"),
  };
}

export function formatClock(minute: number): string {
  const hour = Math.floor(minute / 60) % 24;
  const rest = String(Math.floor(minute % 60)).padStart(2, "0");
  return `${hour % 12 || 12}${rest === "00" ? "" : `:${rest}`} ${hour < 12 ? "AM" : "PM"}`;
}
