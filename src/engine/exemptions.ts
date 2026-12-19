import { agree, localTime, toIso, toMillis } from "./time";
import type { Exemption, Facts } from "./types";

// Each predicate answers yes, no or unknown. "yes" removes only the rule that
// lists the exemption. Nothing here can affect opt-outs.

const DAY = 86_400_000;

export type Answer = "yes" | "no" | "unknown";
export type ExemptionResult = { answer: Answer; detail: string };
export type Context = {
  facts: Facts;
  /** The evaluation instant, in milliseconds. */
  at: number;
  /** Timezone candidates. Empty if any candidate is invalid. */
  zones: string[];
};

const result = (answer: Answer, detail: string): ExemptionResult => ({
  answer,
  detail,
});

function insuranceLicenseInScope({ facts, at, zones }: Context) {
  const { rep, contact, request } = facts;
  const line = request.productLine;
  if (!rep.licensesKnown) {
    return result("unknown", "The rep's licenses are not known");
  }
  if (line === null) {
    return result("unknown", "The product line is not known");
  }
  const covering = rep.licenses.filter(
    (license) => license.status === "active" && license.lines.includes(line),
  );
  // Valid through the end of the expiry date in the contact's local time.
  const validIn = (inState: boolean): Answer =>
    agree(
      zones.map((zone): Answer => {
        const today = localTime(at, zone).toFormat("yyyy-MM-dd");
        return covering.some(
          (license) =>
            (license.state === contact.state) === inState &&
            license.expiresOn >= today,
        )
          ? "yes"
          : "no";
      }),
    );

  const here = validIn(true);
  if (here === "yes") {
    return result("yes", `Active ${contact.state} license covers ${line}`);
  }
  if (here === "unknown") {
    return result("unknown", "License expiry depends on the contact's timezone");
  }
  return validIn(false) === "no"
    ? result("no", `No active license covers ${line} in ${contact.state}`)
    : result(
        "unknown",
        `The only active license covering ${line} is from another state`,
      );
}

/**
 * Whether the contact asked this seller for a call on this number. An inquiry
 * date or a "requested" label alone never answers yes. A request counts for
 * `withinDays` periods of 24 hours, including the last instant. The limit comes
 * from the policy rule; it is a prototype choice, not a legal period.
 */
export function callRequested(
  { facts, at }: Context,
  withinDays: number | null,
): ExemptionResult {
  const oldest = withinDays === null ? -Infinity : at - withinDays * DAY;
  const { contact, phone } = facts;
  const relevant = facts.callRequests.filter(
    (request) =>
      request.orgId === facts.orgId &&
      request.contactId === contact.id &&
      (request.phoneNumberId === null || request.phoneNumberId === phone.id),
  );
  const valid = relevant.find((r) => {
    const requestedAt = toMillis(r.requestedAt);
    return requestedAt < at && requestedAt >= oldest;
  });
  if (valid) {
    return result(
      "yes",
      `The contact requested a call ${valid.phoneNumberId === null ? "on any number" : "on this number"} (source: ${valid.source}, ${toIso(toMillis(valid.requestedAt))})`,
    );
  }
  if (relevant.some((r) => toMillis(r.requestedAt) >= at)) {
    return result("unknown", "The recorded call request does not predate the call");
  }
  if (relevant.length > 0) {
    return result("no", `The recorded call request is more than ${withinDays} days old`);
  }
  switch (contact.solicitationBasis) {
    case "requested":
      return result(
        "unknown",
        "Marked as requested, but no request from this contact covers this number",
      );
    case "unknown":
      return result("unknown", "It is not known whether the call was requested");
    default:
      return result("no", "No call request covers this number");
  }
}

const OTHER_SELLER = result(
  "unknown",
  "The relationship evidence belongs to another seller",
);

/** Purchase and inquiry periods from 47 CFR 64.1200(f)(5). Federal rule only. */
const FEDERAL_PURCHASE_MONTHS = 18;
const FEDERAL_INQUIRY_MONTHS = 3;

function federalRelationship({ facts, at, zones }: Context) {
  const { contact } = facts;
  if (contact.orgId !== facts.orgId) return OTHER_SELLER;
  const ended = termination(facts, at);
  if (ended === "ended") {
    return result("no", "The business relationship was terminated");
  }
  if (ended === "invalid") {
    return result("unknown", "The recorded termination date is in the future");
  }

  const events = [
    { name: "purchase", iso: contact.lastPurchaseAt, months: FEDERAL_PURCHASE_MONTHS },
    { name: "inquiry", iso: contact.lastInquiryAt, months: FEDERAL_INQUIRY_MONTHS },
  ].map((event) => {
    if (event.iso === null) return { ...event, state: "missing" as const };
    const when = toMillis(event.iso);
    if (when > at) return { ...event, state: "future" as const };
    const state = agree(
      zones.map((zone) =>
        when >= localTime(at, zone).minus({ months: event.months }).toMillis()
          ? ("recent" as const)
          : ("expired" as const),
      ),
    );
    return { ...event, state };
  });

  const recent = events.find((event) => event.state === "recent");
  if (recent) {
    return result(
      "yes",
      `A ${recent.name} is recorded within the previous ${recent.months} months`,
    );
  }
  if (events.some((event) => event.state === "future")) {
    return result("unknown", "A recorded relationship date is in the future");
  }
  if (events.some((event) => event.state === "unknown")) {
    return result("unknown", "Relationship expiry depends on the timezone");
  }
  // "cold" records that there is no relationship. Any other basis with a
  // missing date means the evidence is incomplete.
  const missing = events.some((event) => event.state === "missing");
  if (missing && contact.solicitationBasis !== "cold") {
    return result("unknown", "Relationship evidence is missing");
  }
  return result(
    "no",
    missing
      ? "No qualifying purchase or inquiry is recorded"
      : "The recorded purchase and inquiry have both expired",
  );
}

/**
 * Oklahoma and Florida. The plan's sources give no expiry period or definition
 * here, so the federal periods are not applied. Illustrative assumption, not a
 * legal finding: a recorded purchase from the same seller before the call is
 * enough evidence, and an inquiry alone doesn't decide it either way.
 */
function stateRelationship(
  { facts, at }: Context,
  afterTermination: ExemptionResult,
) {
  const { contact } = facts;
  if (contact.orgId !== facts.orgId) return OTHER_SELLER;
  const ended = termination(facts, at);
  if (ended === "ended") return afterTermination;
  if (ended === "invalid") {
    return result("unknown", "The recorded termination date is in the future");
  }
  if (contact.lastPurchaseAt !== null) {
    return toMillis(contact.lastPurchaseAt) < at
      ? result("yes", "A past purchase from this seller is recorded")
      : result("unknown", "The recorded purchase does not predate the call");
  }
  if (contact.lastInquiryAt !== null) {
    return result("unknown", "Only an inquiry is recorded, not a purchase");
  }
  return contact.solicitationBasis === "cold"
    ? result("no", "No business relationship is recorded")
    : result("unknown", "Relationship evidence is missing");
}

function termination(facts: Facts, at: number): "none" | "ended" | "invalid" {
  const iso = facts.contact.relationshipTerminatedAt;
  if (iso === null) return "none";
  return toMillis(iso) <= at ? "ended" : "invalid";
}

export const exemptions: Record<
  Exemption,
  (context: Context) => ExemptionResult
> = {
  insurance_license_in_scope: insuranceLicenseInScope,
  federal_established_business_relationship: federalRelationship,
  oklahoma_existing_business_relationship: (context) =>
    stateRelationship(
      context,
      result("no", "The business relationship was terminated"),
    ),
  // The Florida source covers a "prior or existing" relationship, so ending one
  // doesn't settle the question. It never establishes the exemption.
  florida_prior_or_existing_business_relationship: (context) =>
    stateRelationship(
      context,
      result("unknown", "The relationship ended; its effect needs review"),
    ),
};
