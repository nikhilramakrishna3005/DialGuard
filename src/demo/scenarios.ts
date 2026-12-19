import type { Subject } from "@/engine";
import {
  type ContactKey,
  FINAL_EXPENSE,
  MORTGAGE_PROTECTION,
  type RepKey,
} from "./data";

export type Scenario = {
  id: string;
  rep: RepKey;
  contact: ContactKey;
  /** Index into the contact's phones. */
  phone: number;
  subject: Subject;
  callType: "commercial_solicitation";
  productLine: "life";
  effectiveAt: string;
  expected: "allowed" | "blocked" | "review_required";
  deciding: string;
};

const row = (
  id: string,
  contact: ContactKey,
  rep: RepKey,
  effectiveAt: string,
  expected: Scenario["expected"],
  deciding: string,
  subject: Subject = FINAL_EXPENSE,
): Scenario => ({
  id,
  rep,
  contact,
  phone: 0,
  subject,
  callType: "commercial_solicitation",
  productLine: "life",
  effectiveAt,
  expected,
  deciding,
});

// The test matrix from docs/implementation-plan.md. The plan gives local times
// only, so the dates are chosen here: Wednesday 2026-12-16, and Sunday
// 2026-12-20 for T19. Never change an expected outcome to make a test pass.
export const scenarios: Scenario[] = [
  row("T1", "okCold", "ana", "2026-12-16T20:30:00-06:00", "allowed", "OK-HOURS exempt, § 775C.5(8)"),
  row("T2", "okCold", "ben", "2026-12-16T20:30:00-06:00", "review_required", "Exemption scope unknown"),
  row("T3", "okCold", "cara", "2026-12-16T14:00:00-06:00", "allowed", "Check passes either way"),
  row("T4", "okCold", "dev", "2026-12-16T20:30:00-06:00", "blocked", "OK-HOURS, out of scope"),
  row("T5", "okCustomer", "cara", "2026-12-16T20:30:00-06:00", "allowed", "Exempt, § 775C.5(20)"),
  row("T6", "okCold", "ana", "2026-12-16T21:30:00-06:00", "blocked", "FED-HOURS and AG-WINDOW"),
  row("T7", "okRequested", "ana", "2026-12-16T21:30:00-06:00", "blocked", "AG-WINDOW only; FED-HOURS not applicable"),
  row("T8", "flCold", "ana", "2026-12-16T20:30:00-05:00", "blocked", "FL-CONSERVATIVE-HOURS (illustrative)"),
  row("T9", "flCold", "ana", "2026-12-16T20:00:00-05:00", "allowed", "Window end inclusive"),
  row("T10", "flCold", "ana", "2026-12-16T20:00:01-05:00", "blocked", "FL-CONSERVATIVE-HOURS"),
  row("T11", "flFrequent", "ana", "2026-12-16T10:00:00-05:00", "blocked", "FL-CONSERVATIVE-FREQ, person-level frequency"),
  row("T12", "flFrequent", "ana", "2026-12-16T10:00:00-05:00", "allowed", "Subject scoping", MORTGAGE_PROTECTION),
  row("T13", "txOptedOut", "ben", "2026-12-16T10:00:00-06:00", "blocked", "OPTOUT-SELLER"),
  row("T14", "txNumberOptedOut", "ben", "2026-12-16T10:00:00-06:00", "allowed", "Number-specific scope"),
  row("T15", "flDncUnknown", "ana", "2026-12-16T10:00:00-05:00", "review_required", "FL-DNC check unknown"),
  row("T16", "flRequestedOnDnc", "ana", "2026-12-16T10:00:00-05:00", "allowed", "Not unsolicited, § 501.059(1)(k)"),
  row("T17", "flTwoZones", "ana", "2026-12-16T20:30:00-05:00", "review_required", "Mixed timezone results"),
  row("T18", "flBasisUnknown", "ana", "2026-12-16T10:00:00-05:00", "review_required", "Unknown applicability and unknown check"),
  row("T19", "txCold", "ben", "2026-12-20T10:00:00-06:00", "blocked", "AG-SUNDAY"),
  row("T20", "txCalledTwice", "ben", "2026-12-16T10:00:00-06:00", "blocked", "AG-DAILY"),
];
