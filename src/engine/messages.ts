import type { Context } from "./exemptions";
import { localTime } from "./time";
import type { Evidence } from "./types";

// One plain sentence for the rep. No statute text and no compliance claims.

export const PROBLEM_MESSAGE =
  "Check needed: the call details or policy setup are incomplete or invalid.";

export function blockedMessage(
  evidence: Evidence,
  { facts, at, zones }: Context,
): string {
  const local = (format: string) =>
    [...new Set(zones.map((zone) => localTime(at, zone).toFormat(format)))].join(
      " or ",
    );
  switch (evidence.kind) {
    case "opt_out":
      return facts.optOuts.some((o) => o.scope === "contact")
        ? "Do not dial: this contact asked not to be called."
        : "Do not dial: this contact asked not to be called on this number.";
    case "calling_window":
      return `Do not dial: it is ${local("h:mm a")} for this contact, outside calling hours.`;
    case "frequency_cap":
      return "Do not dial: this contact has reached the limit for recent calls.";
    case "daily_cap":
      return "Do not dial: this contact has reached today's call limit.";
    case "state_dnc":
      return "Do not dial: this number is on the state do-not-call list.";
    case "coverage": // Never blocks.
      return PROBLEM_MESSAGE;
    case "day_restriction":
      return `Do not dial: calls are not made on ${local("cccc")}s.`;
  }
}

export function reviewMessage(evidence: Evidence): string {
  if (evidence.kind === "coverage") {
    return "Check needed: calling rules for this contact's state are not covered.";
  }
  if (evidence.check === "unknown") {
    return evidence.kind === "state_dnc"
      ? "Check needed: this number's state do-not-call status is not known."
      : "Check needed: the contact's timezone is uncertain, and it affects this call.";
  }
  switch (evidence.exemption) {
    case "insurance_license_in_scope":
      return "Check needed: the rep's license for this call can't be confirmed.";
    case "requested":
      return "Check needed: there is no confirmed record that this contact asked for a call.";
    default:
      return "Check needed: the business relationship with this contact can't be confirmed.";
  }
}
