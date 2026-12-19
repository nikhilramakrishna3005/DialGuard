import { afterEach, describe, expect, it, vi } from "vitest";

import { scenarios } from "@/demo/scenarios";
import {
  ENGINE_VERSION,
  evaluate,
  type Facts,
  type PolicySnapshot,
  type Subject,
} from "@/engine";
import recorded from "./fixtures/engine-0.2.0.json";
import {
  agencyA,
  agencyB,
  baseFacts,
  evidenceFor,
  factsFor,
  TEN_AM,
} from "./support";

type FactsPatch = { [K in keyof Facts]?: Facts[K] extends unknown[] | string ? Facts[K] : Partial<Facts[K]> };

const facts = (patch: FactsPatch = {}): Facts => {
  const base = baseFacts();
  return {
    ...base,
    ...patch,
    request: { ...base.request, ...patch.request },
    rep: { ...base.rep, ...patch.rep },
    contact: { ...base.contact, ...patch.contact },
    phone: { ...base.phone, ...patch.phone },
  } as Facts;
};
const attempt = (effectiveAt: string, subject: Subject = "final_expense") => ({
  phoneNumberId: "phone-0",
  subject,
  effectiveAt,
});
const license = (patch: Partial<Facts["rep"]["licenses"][number]> = {}) => ({
  state: "OK",
  lines: ["life"],
  status: "active" as const,
  expiresOn: "2028-12-31",
  ...patch,
});

/** Evidence for one rule. Agency A unless a snapshot is given. */
const rule = (ruleKey: string, f: Facts, at: string, policy = agencyA()) =>
  evidenceFor(evaluate(f, policy, at), ruleKey);

it("allows a call that passes every rule", () => {
  expect(evaluate(facts(), agencyA(), TEN_AM)).toMatchObject({
    engineVersion: ENGINE_VERSION,
    effectiveAt: TEN_AM,
    outcome: "allowed",
    nextCheckAt: null,
    problems: [],
  });
});

describe("federal business relationship (FED-HOURS)", () => {
  // 21:30 in Chicago: the federal window check fails, so applicability decides.
  const AT = "2026-12-16T21:30:00-06:00";
  const fed = (contact: Partial<Facts["contact"]>, at = AT) =>
    rule("FED-HOURS", facts({ contact }), at);
  const existing = { solicitationBasis: "existing_relationship" as const };

  it.each<[string, Partial<Facts["contact"]>, string, string]>([
    ["purchase exactly 18 months ago", { lastPurchaseAt: "2025-06-16T21:30:00-05:00" }, "exempt", "ignored"],
    ["inquiry exactly 3 months ago", { lastInquiryAt: "2026-09-16T21:30:00-05:00" }, "exempt", "ignored"],
    ["purchase at the moment of the call", { lastPurchaseAt: AT }, "exempt", "ignored"],
    ["expired purchase, recent inquiry", { lastPurchaseAt: "2020-01-01T00:00:00Z", lastInquiryAt: "2026-12-01T00:00:00Z" }, "exempt", "ignored"],
    ["both expired by one second", { lastPurchaseAt: "2025-06-16T21:29:59-05:00", lastInquiryAt: "2026-09-16T21:29:59-05:00" }, "applies", "blocked"],
    ["label only, no dates", {}, "unknown", "review"],
    ["expired purchase, inquiry missing", { lastPurchaseAt: "2020-01-01T00:00:00Z" }, "unknown", "review"],
    ["future purchase", { lastPurchaseAt: "2026-12-16T21:30:01-06:00" }, "unknown", "review"],
    ["future inquiry, expired purchase", { lastPurchaseAt: "2020-01-01T00:00:00Z", lastInquiryAt: "2027-01-01T00:00:00Z" }, "unknown", "review"],
    ["terminated, recent purchase", { lastPurchaseAt: "2026-12-01T00:00:00Z", relationshipTerminatedAt: "2026-12-10T00:00:00Z" }, "applies", "blocked"],
    ["termination dated in the future", { lastPurchaseAt: "2026-12-01T00:00:00Z", relationshipTerminatedAt: "2027-01-01T00:00:00Z" }, "unknown", "review"],
  ])("%s", (_name, contact, applicability, result) => {
    expect(fed({ ...existing, ...contact })).toMatchObject({ applicability, result });
  });

  it("treats a cold contact with no dates as confirmed absence", () => {
    expect(fed({ solicitationBasis: "cold" })).toMatchObject({ applicability: "applies", result: "blocked" });
  });

  it("treats an unknown basis with no dates as missing evidence", () => {
    expect(fed({ solicitationBasis: "unknown" })).toMatchObject({ applicability: "unknown", result: "review" });
  });

  it("measures the period from effectiveAt, not from today", () => {
    const noon = "2026-12-01T12:00:00-06:00";
    const contact = { ...existing, lastPurchaseAt: noon, lastInquiryAt: noon };
    expect(fed(contact, "2028-05-31T21:30:00-05:00").applicability).toBe("exempt");
    expect(fed(contact, "2028-06-02T21:30:00-05:00").applicability).toBe("applies");
  });

  it("uses calendar months at the end of a short month", () => {
    // 18 months before 2027-08-31 is 2026-02-28.
    const at = "2027-08-31T21:30:00-05:00";
    const old = { ...existing, lastInquiryAt: "2020-01-01T00:00:00Z" };
    expect(fed({ ...old, lastPurchaseAt: "2026-02-28T21:30:00-06:00" }, at).applicability).toBe("exempt");
    expect(fed({ ...old, lastPurchaseAt: "2026-02-28T21:29:59-06:00" }, at).applicability).toBe("applies");
  });
});

describe("call requests", () => {
  const LATE = "2026-12-16T21:30:00-06:00";
  const request = (patch: Partial<Facts["callRequests"][number]> = {}) => ({
    orgId: "org-a",
    contactId: "contact",
    phoneNumberId: null,
    requestedAt: "2026-12-10T12:00:00-06:00",
    source: "web_form",
    ...patch,
  });
  type Case = [string, Partial<Facts["contact"]>, Facts["callRequests"], string];
  const requested = { solicitationBasis: "requested" as const };
  const cold = { solicitationBasis: "cold" as const };

  it.each<Case>([
    ["contact-wide request", requested, [request()], "not_applicable"],
    ["request for this number", requested, [request({ phoneNumberId: "phone-0" })], "not_applicable"],
    ["request exactly 30 days old", requested, [request({ requestedAt: "2026-11-16T21:30:00-06:00" })], "not_applicable"],
    ["request one millisecond older than 30 days", cold, [request({ requestedAt: "2026-11-16T21:29:59.999-06:00" })], "applies"],
    ["request one millisecond before the call", requested, [request({ requestedAt: "2026-12-16T21:29:59.999-06:00" })], "not_applicable"],
    ["expired request, then a new one", requested, [request({ requestedAt: "2015-01-01T00:00:00Z" }), request()], "not_applicable"],
    ["expired request and a future one", requested, [request({ requestedAt: "2015-01-01T00:00:00Z" }), request({ requestedAt: "2027-01-01T00:00:00Z" })], "unknown"],
    // The request has expired, but the relationship evidence is still missing.
    ["expired request, relationship not known", requested, [request({ requestedAt: "2015-01-01T00:00:00Z" })], "unknown"],
    ["evidence without the label", cold, [request()], "not_applicable"],
    ["one valid request among invalid ones", requested, [request({ orgId: "org-b" }), request({ requestedAt: "2027-01-01T00:00:00Z" }), request()], "not_applicable"],
    ["label only", requested, [], "unknown"],
    ["label and a recent inquiry", { ...requested, relationshipTerminatedAt: "2026-12-12T00:00:00Z", lastInquiryAt: "2026-12-10T00:00:00Z" }, [], "unknown"],
    ["request in the future", requested, [request({ requestedAt: "2026-12-16T21:30:01-06:00" })], "unknown"],
    ["request at the moment of the call", requested, [request({ requestedAt: LATE })], "unknown"],
    ["future request on a cold contact", cold, [request({ requestedAt: "2027-01-01T00:00:00Z" })], "unknown"],
    ["request for another number", requested, [request({ phoneNumberId: "phone-1" })], "unknown"],
    ["request to another seller", requested, [request({ orgId: "org-b" })], "unknown"],
    ["request from another contact", requested, [request({ contactId: "someone" })], "unknown"],
    ["request for another number, cold contact", cold, [request({ phoneNumberId: "phone-1" })], "applies"],
    ["unknown basis", { solicitationBasis: "unknown" }, [], "unknown"],
  ])("%s", (_name, contact, callRequests, applicability) => {
    const fed = rule("FED-HOURS", facts({ contact, callRequests }), LATE);
    expect(fed.applicability).toBe(applicability);
    const fl = facts({
      contact: { ...contact, state: "FL", relationshipTerminatedAt: null, lastInquiryAt: null },
      phone: { onStateDnc: true },
      callRequests,
    });
    expect(rule("FL-DNC", fl, LATE).applicability).toBe(applicability);
  });

  it("takes the period from the policy, in 24-hour days from effectiveAt", () => {
    const at = "2027-03-15T22:00:00-05:00";
    const check = (unlessRequested: unknown, requestedAt: string) => {
      const policy = agencyA();
      policy.sets[1].rules = policy.sets[1].rules.map((r) => {
        const fed = r as { ruleKey: string; applicability: object };
        return fed.ruleKey === "FED-HOURS" ? { ...fed, applicability: { ...fed.applicability, unlessRequested } } : fed;
      });
      const f = facts({ contact: cold, callRequests: [request({ requestedAt })] });
      return rule("FED-HOURS", f, at, policy).applicability;
    };
    // The clocks change on March 14, so 7 days ago is 21:00 local, not 22:00.
    expect(check({ withinDays: 7 }, "2027-03-08T21:00:00-06:00")).toBe("not_applicable");
    expect(check({ withinDays: 7 }, "2027-03-08T20:59:59-06:00")).toBe("applies");
    expect(check({ withinDays: 30 }, "2027-03-08T20:59:59-06:00")).toBe("not_applicable");
    // Statutory v3 had no limit.
    expect(check(true, "2015-01-01T00:00:00Z")).toBe("not_applicable");
  });

  it("notes that the period is a prototype policy", () => {
    expect(rule("FED-HOURS", facts(), LATE).interpretationNote).toBe(
      "A recorded call request counts for 30 days. This is a conservative prototype policy, not a legal requirement",
    );
  });

  it("a label without evidence needs review instead of passing", () => {
    const f = facts({ contact: { state: "FL", ...requested }, phone: { onStateDnc: true } });
    expect(evaluate(f, agencyA(), TEN_AM)).toMatchObject({
      outcome: "review_required",
      message: "Check needed: there is no confirmed record that this contact asked for a call.",
    });
  });

  it("never outranks an opt-out", () => {
    const f = facts({ contact: requested, callRequests: [request()], optOuts: [{ scope: "contact" }] });
    expect(evaluate(f, agencyA(), TEN_AM).outcome).toBe("blocked");
  });

  it("records the source and time in the evidence", () => {
    expect(rule("FED-HOURS", facts({ callRequests: [request()] }), LATE)).toMatchObject({
      exemption: "requested",
      applicabilityDetail: "The contact requested a call on any number (source: web_form, 2026-12-10T18:00:00.000Z)",
    });
  });
});

describe("state business relationships", () => {
  const OLD_PURCHASE = "2015-01-01T00:00:00Z";
  const cases: [string, Partial<Facts["contact"]>, string, string][] = [
    // name, contact, Oklahoma, Florida
    ["label only", { solicitationBasis: "existing_relationship" }, "unknown", "unknown"],
    ["old purchase: no federal expiry", { solicitationBasis: "existing_relationship", lastPurchaseAt: OLD_PURCHASE }, "exempt", "exempt"],
    ["inquiry only", { solicitationBasis: "existing_relationship", lastInquiryAt: "2026-12-01T00:00:00Z" }, "unknown", "unknown"],
    ["future purchase", { solicitationBasis: "existing_relationship", lastPurchaseAt: "2027-01-01T00:00:00Z" }, "unknown", "unknown"],
    ["no relationship recorded", { solicitationBasis: "cold" }, "applies", "applies"],
    ["terminated", { solicitationBasis: "existing_relationship", lastPurchaseAt: OLD_PURCHASE, relationshipTerminatedAt: "2026-01-01T00:00:00Z" }, "applies", "unknown"],
  ];
  // Only a health license, so the Oklahoma license exemption is a clear "no".
  const rep = { licenses: [license({ lines: ["health"] })] };

  it.each(cases)("%s", (_name, contact, oklahoma, florida) => {
    const ok = facts({ rep, contact: { state: "OK", ...contact } });
    expect(rule("OK-HOURS", ok, "2026-12-16T20:30:00-06:00").applicability).toBe(oklahoma);
    expect(rule("OK-FREQ", ok, TEN_AM).applicability).toBe(oklahoma);
    const fl = facts({ contact: { state: "FL", ...contact }, phone: { onStateDnc: true } });
    expect(rule("FL-DNC", fl, TEN_AM).applicability).toBe(florida);
  });

  it("needs a purchase that predates the call", () => {
    const at = "2026-12-16T20:30:00-06:00";
    const ok = (lastPurchaseAt: string) =>
      rule("OK-HOURS", facts({ rep, contact: { state: "OK", lastPurchaseAt } }), at).applicability;
    expect(ok("2026-12-16T20:29:59-06:00")).toBe("exempt");
    expect(ok(at)).toBe("unknown");
  });

  it("doesn't accept another seller's purchase", () => {
    const contact = { orgId: "org-b", lastPurchaseAt: "2026-12-01T00:00:00Z" };
    const at = "2026-12-16T21:30:00-06:00";
    const ok = facts({ rep, contact: { state: "OK", ...contact } });
    const fl = facts({ contact: { state: "FL", ...contact }, phone: { onStateDnc: true } });
    expect(rule("OK-HOURS", ok, at).applicability).toBe("unknown");
    expect(rule("FED-HOURS", ok, at).applicability).toBe("unknown");
    expect(rule("FL-DNC", fl, at).applicability).toBe("unknown");
  });

  it("an Oklahoma exemption removes only the Oklahoma rules", () => {
    const f = facts({ rep, contact: { state: "OK", lastPurchaseAt: OLD_PURCHASE } });
    const result = evaluate(f, agencyA(), "2026-12-16T21:30:00-06:00");
    expect(evidenceFor(result, "OK-HOURS").result).toBe("ignored");
    expect(evidenceFor(result, "FED-HOURS").result).toBe("blocked");
    expect(evidenceFor(result, "AG-WINDOW").result).toBe("blocked");
  });
});

describe("insurance license exemption", () => {
  const AT = "2026-12-16T20:30:00-06:00";
  const ok = (rep: Partial<Facts["rep"]>, productLine: string | null = "life", tz = ["America/Chicago"]) =>
    rule(
      "OK-HOURS",
      facts({ rep, contact: { state: "OK" }, request: { productLine }, phone: { tzCandidates: tz } }),
      AT,
    );

  it.each<[string, Partial<Facts["rep"]>, string]>([
    ["valid on its expiry date", { licenses: [license({ expiresOn: "2026-12-16" })] }, "exempt"],
    ["expired the day before", { licenses: [license({ expiresOn: "2026-12-15" })] }, "applies"],
    ["inactive", { licenses: [license({ status: "inactive" })] }, "applies"],
    ["wrong product line", { licenses: [license({ lines: ["health"] })] }, "applies"],
    ["no licenses", { licenses: [] }, "applies"],
    ["another state only", { licenses: [license({ state: "TX" })] }, "unknown"],
    ["expired in another state", { licenses: [license({ state: "TX", expiresOn: "2020-01-01" })] }, "applies"],
    ["expired here, active elsewhere", { licenses: [license({ expiresOn: "2020-01-01" }), license({ state: "TX" })] }, "unknown"],
    ["licenses not known", { licensesKnown: false, licenses: [] }, "unknown"],
  ])("%s", (_name, rep, applicability) => {
    expect(ok(rep).applicability).toBe(applicability);
  });

  it("is unknown without a product line", () => {
    expect(ok({}, null).applicability).toBe("unknown");
  });

  it("is unknown when expiry depends on the timezone", () => {
    // 20:30 on the 16th in Chicago is already the 17th in London.
    const rep = { licenses: [license({ expiresOn: "2026-12-16" })] };
    expect(ok(rep, "life", ["America/Chicago", "Europe/London"]).applicability).toBe("unknown");
  });
});

describe("mandatory opt-out", () => {
  it("blocks even when every exemption applies", () => {
    const f = facts({
      contact: {
        state: "OK",
        solicitationBasis: "requested",
        lastPurchaseAt: "2026-12-01T00:00:00Z",
        lastInquiryAt: "2026-12-01T00:00:00Z",
      },
      callRequests: [{ orgId: "org-a", contactId: "contact", phoneNumberId: null, requestedAt: "2026-12-01T00:00:00Z", source: "web_form" }],
      optOuts: [{ scope: "contact" }],
    });
    const result = evaluate(f, agencyA(), TEN_AM);
    expect(result.outcome).toBe("blocked");
    expect(result.nextCheckAt).toBeNull();
    expect(result.message).toBe("Do not dial: this contact asked not to be called.");
  });

  it("blocks ahead of uncertain rules and policy problems", () => {
    const policy = agencyA();
    policy.sets = policy.sets.filter((s) => s.layer !== "statutory");
    const f = facts({
      contact: { state: "FL", solicitationBasis: "unknown" },
      phone: { onStateDnc: null },
      optOuts: [{ scope: "contact" }],
    });
    expect(evaluate(f, agencyA(), TEN_AM).outcome).toBe("blocked");
    expect(evaluate(f, policy, TEN_AM).outcome).toBe("blocked");
  });

  it("blocks even if the rule was wrongly given conditions", () => {
    const policy = agencyA();
    const optOutRule = policy.sets[0].rules[0] as object;
    policy.sets[0].rules = [
      { ...optOutRule, applicability: { states: ["OK"], exemptions: ["insurance_license_in_scope"] } },
    ];
    const result = evaluate(facts({ optOuts: [{ scope: "contact" }] }), policy, TEN_AM);
    expect(result.outcome).toBe("blocked");
    expect(result.problems).toHaveLength(1);
  });

  it("limits a number opt-out to that number", () => {
    const f = facts({ optOuts: [{ scope: "number", phoneNumberId: "phone-0" }] });
    expect(evaluate(f, agencyA(), TEN_AM).outcome).toBe("blocked");
    f.phone.id = "phone-1";
    expect(evaluate(f, agencyA(), TEN_AM).outcome).toBe("allowed");
  });
});

describe("state coverage", () => {
  const inState = (state: string, patch: FactsPatch = {}) =>
    facts({ ...patch, contact: { ...patch.contact, state } });

  it.each(["CA", "NY", "GA", "DC"])("%s needs review even when every rule passes", (state) => {
    const result = evaluate(inState(state), agencyA(), TEN_AM);
    expect(result).toMatchObject({
      outcome: "review_required",
      nextCheckAt: null,
      problems: [],
      message: "Check needed: calling rules for this contact's state are not covered.",
    });
    expect(result.evidence.filter((e) => e.result === "review").map((e) => e.ruleKey)).toEqual(["COVERAGE"]);
    expect(evidenceFor(result, "COVERAGE").detail).toContain("Unsupported state");
  });

  it("can't be exempted in an unsupported state", () => {
    const contact = { solicitationBasis: "requested" as const, lastPurchaseAt: "2026-12-01T00:00:00Z" };
    const callRequests = [{ orgId: "org-a", contactId: "contact", phoneNumberId: null, requestedAt: "2026-12-01T00:00:00Z", source: "web_form" }];
    expect(evaluate(inState("CA", { contact, callRequests }), agencyA(), TEN_AM).outcome).toBe("review_required");
  });

  it("a block outranks an unsupported state", () => {
    const optedOut = evaluate(inState("CA", { optOuts: [{ scope: "contact" }] }), agencyA(), TEN_AM);
    expect(optedOut).toMatchObject({
      outcome: "blocked",
      message: "Do not dial: this contact asked not to be called.",
    });
    expect(evidenceFor(optedOut, "COVERAGE").result).toBe("review");

    const tooLate = evaluate(inState("CA"), agencyA(), "2026-12-16T21:30:00-06:00");
    expect(tooLate).toMatchObject({ outcome: "blocked", nextCheckAt: null });
  });

  it("allows Texas and records its limited coverage", () => {
    const result = evaluate(inState("TX"), agencyA(), TEN_AM);
    expect(result.outcome).toBe("allowed");
    expect(evidenceFor(result, "COVERAGE")).toMatchObject({
      result: "pass",
      detail: "Limited coverage: only federal and agency rules were checked. TX state law was not evaluated",
    });
  });

  it("an opt-out blocks in Texas", () => {
    const f = inState("TX", { optOuts: [{ scope: "contact" }] });
    expect(evaluate(f, agencyA(), TEN_AM).outcome).toBe("blocked");
  });

  it.each(["OK", "FL"])("%s is modeled, with limits noted", (state) => {
    const result = evaluate(inState(state), agencyA(), TEN_AM);
    expect(result.outcome).toBe("allowed");
    expect(evidenceFor(result, "COVERAGE")).toMatchObject({
      result: "pass",
      detail: `Selected ${state} state rules are modeled`,
      interpretationNote: expect.stringContaining("Not complete coverage"),
    });
  });
});

describe("calling window", () => {
  it.each([
    ["07:59:59", "fail"],
    ["08:00:00", "pass"],
    ["21:00:00", "pass"],
    ["21:00:00.999", "pass"],
    ["21:00:01", "fail"],
  ])("%s is a %s", (time, check) => {
    expect(rule("AG-WINDOW", facts(), `2026-12-16T${time}-06:00`).check).toBe(check);
  });
});

describe("timezone candidates", () => {
  const tz = { tzCandidates: ["America/New_York", "America/Chicago"] };
  const check = (key: string, at: string, attempts: Facts["attempts"] = []) =>
    rule(key, facts({ phone: tz, attempts }), at).check;

  it("needs every zone to agree", () => {
    expect(check("AG-WINDOW", "2026-12-16T12:00:00-05:00")).toBe("pass");
    expect(check("AG-WINDOW", "2026-12-16T21:30:00-05:00")).toBe("unknown");
    expect(check("AG-WINDOW", "2026-12-16T23:30:00-05:00")).toBe("fail");
  });

  it("applies to weekdays and local days as well", () => {
    // 00:30 on Sunday in New York is 23:30 on Saturday in Chicago.
    expect(check("AG-SUNDAY", "2026-12-20T00:30:00-05:00")).toBe("unknown");
    // Both calls are "today" in Chicago and "yesterday" in New York.
    expect(
      check("AG-DAILY", "2026-12-17T00:30:00-05:00", [
        attempt("2026-12-16T10:00:00-05:00"),
        attempt("2026-12-16T11:00:00-05:00"),
      ]),
    ).toBe("unknown");
  });
});

describe("daylight saving time", () => {
  const eastern = { tzCandidates: ["America/New_York"] };
  const daily = (at: string, attempts: string[]) =>
    rule("AG-DAILY", facts({ phone: eastern, attempts: attempts.map((a) => attempt(a)) }), at).check;

  // 2027-03-14 is a Sunday, which Agency A blocks. Agency B has no Sunday rule.
  it("12:30 UTC is 07:30 EST on March 13 and 08:30 EDT on March 14", () => {
    const f = facts({ phone: eastern });
    expect(evaluate(f, agencyB(), "2027-03-13T12:30:00Z").outcome).toBe("blocked");
    expect(evaluate(f, agencyB(), "2027-03-14T12:30:00Z").outcome).toBe("allowed");
    expect(
      evaluate(f, agencyA(), "2027-03-14T12:30:00Z").evidence
        .filter((e) => e.result === "blocked")
        .map((e) => e.ruleKey),
    ).toEqual(["AG-SUNDAY"]);
  });

  it("counts the 25-hour November day as one day", () => {
    const day = ["2027-11-07T00:30:00-04:00", "2027-11-07T23:30:00-05:00"];
    expect(daily("2027-11-07T23:45:00-05:00", day)).toBe("fail");
    expect(daily("2027-11-08T00:10:00-05:00", day)).toBe("pass");
  });

  it("counts the 23-hour March day as one day", () => {
    const day = ["2027-03-14T00:30:00-05:00", "2027-03-14T23:30:00-04:00"];
    expect(daily("2027-03-14T23:45:00-04:00", day)).toBe("fail");
    expect(daily("2027-03-15T00:10:00-04:00", day)).toBe("pass");
  });

  it("measures the 24-hour frequency window in elapsed hours", () => {
    const f = (first: string) =>
      facts({
        contact: { state: "FL" },
        phone: eastern,
        attempts: [first, "2027-11-07T09:00:00-05:00", "2027-11-07T09:30:00-05:00"].map((a) => attempt(a)),
      });
    // 24 hours before 10:00 EST on November 7 is 11:00 EDT on November 6.
    const at = "2027-11-07T10:00:00-05:00";
    expect(rule("FL-CONSERVATIVE-FREQ", f("2027-11-06T11:00:00-04:00"), at).check).toBe("fail");
    expect(rule("FL-CONSERVATIVE-FREQ", f("2027-11-06T10:59:59-04:00"), at).check).toBe("pass");
  });
});

describe("attempt counting", () => {
  const AT = "2026-12-16T10:00:00-05:00";
  const freq = (attempts: Facts["attempts"]) =>
    rule("FL-CONSERVATIVE-FREQ", facts({ contact: { state: "FL" }, phone: { tzCandidates: ["America/New_York"] }, attempts }), AT);
  const two = [attempt("2026-12-15T15:00:00-05:00"), attempt("2026-12-16T09:00:00-05:00")];

  it("includes an attempt exactly 24 hours old and drops an older one", () => {
    expect(freq([...two, attempt("2026-12-15T10:00:00-05:00")]).check).toBe("fail");
    expect(freq([...two, attempt("2026-12-15T09:59:59.999-05:00")]).check).toBe("pass");
  });

  it("counts an attempt at the same instant and excludes future ones", () => {
    expect(freq([...two, attempt(AT)]).check).toBe("fail");
    expect(freq([...two, attempt("2026-12-16T10:00:00.001-05:00")]).check).toBe("pass");
    const daily = (last: string) =>
      rule("AG-DAILY", facts({ attempts: [attempt("2026-12-16T09:00:00-06:00"), attempt(last)] }), TEN_AM).check;
    expect(daily(TEN_AM)).toBe("fail");
    expect(daily("2026-12-16T11:00:00-06:00")).toBe("pass");
  });

  it("counts every number and only the same subject", () => {
    const other = { ...attempt("2026-12-16T08:30:00-05:00"), phoneNumberId: "phone-1" };
    expect(freq([...two, other]).check).toBe("fail");
    expect(freq([...two, { ...other, subject: "mortgage_protection" }]).check).toBe("pass");
  });

  it("applies the Oklahoma cap to an unlicensed rep", () => {
    const f = facts({
      rep: { licenses: [] },
      contact: { state: "OK" },
      attempts: ["2026-12-15T12:00:00-06:00", "2026-12-15T13:00:00-06:00", "2026-12-16T09:00:00-06:00"].map((a) => attempt(a)),
    });
    expect(rule("OK-FREQ", f, TEN_AM).result).toBe("blocked");
  });
});

describe("nextCheckAt", () => {
  const next = (f: Facts, at: string) => evaluate(f, agencyA(), at).nextCheckAt;

  it("is when the window next opens", () => {
    expect(next(facts(), "2026-12-16T06:00:00-06:00")).toBe("2026-12-16T14:00:00.000Z");
    expect(next(facts(), "2026-12-16T21:30:00-06:00")).toBe("2026-12-17T14:00:00.000Z");
  });

  it("skips times that other rules would block", () => {
    // Saturday night: Sunday is blocked, and Monday opens at 08:00, not 00:00.
    expect(next(facts(), "2026-12-19T21:30:00-06:00")).toBe("2026-12-21T14:00:00.000Z");
  });

  it("waits for the oldest counted attempt to leave the window", () => {
    const f = facts({
      contact: { state: "FL" },
      phone: { tzCandidates: ["America/New_York"] },
      attempts: ["2026-12-15T14:00:00-05:00", "2026-12-15T17:00:00-05:00", "2026-12-16T09:00:00-05:00"].map((a) => attempt(a)),
    });
    expect(next(f, "2026-12-16T10:00:00-05:00")).toBe("2026-12-16T19:00:00.001Z");
  });

  it("waits until every timezone candidate passes", () => {
    const f = facts({ phone: { tzCandidates: ["America/New_York", "America/Chicago"] } });
    expect(next(f, "2026-12-16T21:30:00-05:00")).toBe("2026-12-17T14:00:00.000Z");
  });

  it("handles the clock change", () => {
    // 08:00 EST is 13:00 UTC, and 08:00 EDT is 12:00 UTC. Sunday is blocked.
    const f = facts({ phone: { tzCandidates: ["America/New_York"] } });
    expect(next(f, "2027-03-12T22:00:00-05:00")).toBe("2027-03-13T13:00:00.000Z");
    expect(next(f, "2027-03-13T22:00:00-05:00")).toBe("2027-03-15T12:00:00.000Z");
  });

  it("is null when time alone can't resolve the result", () => {
    const at = "2026-12-16T21:30:00-06:00";
    expect(next(facts({ optOuts: [{ scope: "contact" }] }), at)).toBeNull();
    expect(next(facts({ contact: { state: "FL" }, phone: { onStateDnc: true } }), at)).toBeNull();
    expect(next(facts({ contact: { state: "FL" }, phone: { onStateDnc: null } }), at)).toBeNull();
  });
});

describe("invalid input is never allowed", () => {
  const expectReview = (f: Facts, policy: PolicySnapshot, problem: RegExp, at = TEN_AM) => {
    const result = evaluate(f, policy, at);
    expect(result.outcome).toBe("review_required");
    expect(result.nextCheckAt).toBeNull();
    expect(result.problems.join("\n")).toMatch(problem);
  };
  const edit = (change: (sets: PolicySnapshot["sets"]) => void) => {
    const policy = agencyA();
    change(policy.sets);
    return policy;
  };
  const patchRule = (key: string, patch: object) =>
    edit((sets) => {
      for (const set of sets) {
        set.rules = set.rules.map((r) =>
          (r as { ruleKey: string }).ruleKey === key ? { ...(r as object), ...patch } : r,
        );
      }
    });

  it.each(["mandatory", "statutory", "agency"])("missing %s policy", (layer) => {
    const policy = edit((sets) => void sets.splice(sets.findIndex((s) => s.layer === layer), 1));
    expectReview(facts(), policy, new RegExp(`Missing ${layer} policy set`));
  });

  it.each<[string, PolicySnapshot, RegExp]>([
    ["no sets", { sets: [] }, /Missing mandatory/],
    ["no snapshot", undefined as unknown as PolicySnapshot, /Invalid policy snapshot/],
    ["malformed set", edit((s) => void ((s[1] as { version: unknown }).version = "2")), /Malformed policy set/],
    ["empty set", edit((s) => void (s[2].rules = [])), /Malformed policy set/],
    ["two sets in one layer", edit((s) => void s.push({ ...s[2], id: "other" })), /More than one agency/],
    ["another organization's set", edit((s) => void (s[2].orgId = "org-b")), /wrong organization/],
    ["no opt-out rule", edit((s) => void (s[0].rules = [s[2].rules[0]])), /Missing mandatory opt-out/],
    ["unsupported kind", patchRule("AG-DAILY", { kind: "weekly_cap" }), /Malformed rule AG-DAILY.*kind/],
    ["wrong params", patchRule("AG-DAILY", { params: { max: 0 } }), /Malformed rule AG-DAILY/],
    ["extra params", patchRule("AG-DAILY", { params: { max: 2, per: "rep" } }), /Malformed rule AG-DAILY/],
    ["window that ends before it starts", patchRule("AG-WINDOW", { params: { start: "21:00", end: "08:00" } }), /Malformed rule AG-WINDOW/],
    ["invalid weekday", patchRule("AG-SUNDAY", { params: { weekdays: [0] } }), /Malformed rule AG-SUNDAY/],
    ["unknown exemption", patchRule("FED-HOURS", { applicability: { states: "*", exemptions: ["vip"] } }), /Malformed rule FED-HOURS/],
    ["unknown condition", patchRule("FED-HOURS", { applicability: { states: "*", counties: ["Dade"] } }), /Malformed rule FED-HOURS/],
    ["label-only relationship from statutory v1", patchRule("FED-HOURS", { applicability: { states: "*", excludeBases: ["requested", "existing_relationship"] } }), /Malformed rule FED-HOURS/],
    ["label-only request from statutory v2", patchRule("FED-HOURS", { applicability: { states: "*", excludeBases: ["requested"] } }), /Malformed rule FED-HOURS/],
    ["request period of zero days", patchRule("FED-HOURS", { applicability: { states: "*", unlessRequested: { withinDays: 0 } } }), /Malformed rule FED-HOURS/],
    ["conditional opt-out rule", patchRule("OPTOUT-SELLER", { applicability: { states: ["OK"] } }), /mandatory and unconditional/],
    ["a rule using the reserved coverage key", patchRule("AG-DAILY", { ruleKey: "COVERAGE" }), /Duplicate rule key COVERAGE/],
    ["duplicate rule keys", patchRule("AG-DAILY", { ruleKey: "AG-WINDOW" }), /Duplicate rule key AG-WINDOW/],
  ])("policy: %s", (_name, policy, problem) => expectReview(facts(), policy, problem));

  it.each<[string, Facts, RegExp]>([
    ["invalid timezone", facts({ phone: { tzCandidates: ["Mars/Olympus"] } }), /Invalid timezone/],
    ["one invalid timezone of two", facts({ phone: { tzCandidates: ["America/Chicago", "Nope"] } }), /Invalid timezone/],
    ["no timezone", facts({ phone: { tzCandidates: [] } }), /tzCandidates/],
    ["no subject", facts({ request: { subject: "" as Subject } }), /request\.subject/],
    ["respelled subject", facts({ request: { subject: "Final Expense" as Subject } }), /request\.subject/],
    ["respelled subject in history", facts({ attempts: [attempt(TEN_AM, "final-expense" as Subject)] }), /attempts\.0\.subject/],
    ["another organization's contact", facts({ contact: { orgId: "org-b" } }), /contact belongs to another organization/],
    ["unsupported call type", facts({ request: { callType: "service_call" as "commercial_solicitation" } }), /request\.callType/],
    ["missing state", facts({ contact: { state: undefined } }), /contact\.state/],
    ["opt-outs not loaded", facts({ optOuts: undefined }), /optOuts/],
    ["call requests not loaded", facts({ callRequests: undefined }), /callRequests/],
    ["attempts not loaded", facts({ attempts: undefined }), /attempts/],
    ["invalid attempt time", facts({ attempts: [attempt("yesterday")] }), /attempts\.0\.effectiveAt/],
    ["no facts", null as unknown as Facts, /facts/],
  ])("facts: %s", (_name, f, problem) => expectReview(f, agencyA(), problem));

  it.each(["", "now", "2026-12-16", "2026-12-16T10:00:00"])("effectiveAt %j", (at) =>
    expectReview(facts(), agencyA(), /Invalid effectiveAt/, at),
  );
});

describe("historical decisions", () => {
  // Recorded with engine 0.2.0 and statutory v3. Never regenerate this file: if
  // this test fails, the engine can no longer replay stored decisions.
  it.each(recorded.decisions)("$id recorded with engine 0.2.0 replays the same", ({ facts: f, evaluation }) => {
    expect(evaluation.engineVersion).toBe("0.2.0");
    const replayed = evaluate(f as Facts, recorded.policySnapshot as PolicySnapshot, evaluation.effectiveAt);
    expect({ ...replayed, engineVersion: "0.2.0" }).toEqual(evaluation);
  });
});

describe("determinism", () => {
  afterEach(() => void vi.useRealTimers());

  it("replays from stored JSON, whatever the system clock and row order", () => {
    for (const scenario of scenarios) {
      const f = factsFor(scenario);
      const policy = agencyA();
      const first = evaluate(f, policy, scenario.effectiveAt);

      const stored = JSON.parse(JSON.stringify({ f, policy })) as { f: Facts; policy: PolicySnapshot };
      stored.policy.sets.reverse();
      for (const set of stored.policy.sets) set.rules.reverse();
      vi.useFakeTimers({ now: new Date("2099-07-04T03:00:00Z") });
      expect(evaluate(stored.f, stored.policy, scenario.effectiveAt)).toEqual(first);
      vi.useRealTimers();
    }
  });

  it("doesn't change its inputs", () => {
    const f = factsFor(scenarios[10]);
    const policy = agencyA();
    const before = structuredClone({ f, policy });
    evaluate(f, policy, scenarios[10].effectiveAt);
    expect({ f, policy }).toEqual(before);
  });

  it("gives complete evidence for a rule", () => {
    const t8 = scenarios[7];
    expect(rule("FL-CONSERVATIVE-HOURS", factsFor(t8), t8.effectiveAt)).toEqual({
      ruleKey: "FL-CONSERVATIVE-HOURS",
      ruleGroup: "FL-CONSERVATIVE",
      kind: "calling_window",
      layer: "agency",
      policySetId: "agency",
      policyVersion: 2,
      applicability: "applies",
      applicabilityDetail: "Applies",
      exemption: null,
      check: "fail",
      detail: "20:30:00 in America/New_York, window 08:00–20:00",
      result: "blocked",
      citation: {
        label: "Fla. Stat. § 501.616(6), § 501.604, § 501.603(2), (11)",
        url: "https://www.flsenate.gov/Laws/Statutes/2026/501.616",
      },
      interpretationNote: "Illustrative conservative reading; requires counsel review",
    });
  });
});
