import type { policyRules } from "@/db/schema";

export type PolicyRuleSeed = Omit<
  typeof policyRules.$inferInsert,
  "id" | "policySetId"
>;

// Rules, layers and citations come from the rules table in
// docs/implementation-plan.md. Do not add rules that are not in the plan.

const FL_STATUTES = "https://www.flsenate.gov/Laws/Statutes/2026";
const CFR_64_1200 =
  "https://www.ecfr.gov/current/title-47/chapter-I/subchapter-B/part-64/subpart-L/section-64.1200";
const OK_775C_4 =
  "https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os15.pdf?section=15-775C.4";

const SOLICITATION: ["commercial_solicitation"] = ["commercial_solicitation"];

export const mandatoryRules: PolicyRuleSeed[] = [
  {
    ruleKey: "OPTOUT-SELLER",
    kind: "opt_out",
    params: {},
    applicability: { states: "*" },
    citationLabel: "Agency policy; Florida basis § 501.059(5)",
    citationUrl: `${FL_STATUTES}/501.059`,
  },
];

const okApplicability: PolicyRuleSeed["applicability"] = {
  states: ["OK"],
  callTypes: SOLICITATION,
  exemptions: [
    "insurance_license_in_scope",
    "oklahoma_existing_business_relationship",
  ],
};
const okCitation = {
  citationLabel: "15 O.S. § 775C.4; exemptions § 775C.5(8), (20)",
  citationUrl: OK_775C_4,
};

// A prototype setting. To change it, publish a new statutory version.
const REQUEST_VALID_DAYS = 30;
const requestNote = `A recorded call request counts for ${REQUEST_VALID_DAYS} days. This is a conservative prototype policy, not a legal requirement`;

export const statutoryRules: PolicyRuleSeed[] = [
  {
    ruleKey: "FED-HOURS",
    kind: "calling_window",
    params: { start: "08:00", end: "21:00" },
    applicability: {
      states: "*",
      callTypes: SOLICITATION,
      unlessRequested: { withinDays: REQUEST_VALID_DAYS },
      exemptions: ["federal_established_business_relationship"],
    },
    interpretationNote: requestNote,
    citationLabel: "47 CFR 64.1200(c)(1), (f)(5), (f)(15)",
    citationUrl: CFR_64_1200,
  },
  {
    ruleKey: "OK-HOURS",
    kind: "calling_window",
    params: { start: "08:00", end: "20:00" },
    applicability: okApplicability,
    ...okCitation,
  },
  {
    ruleKey: "OK-FREQ",
    kind: "frequency_cap",
    params: { max: 3, windowHours: 24, sameSubject: true },
    applicability: okApplicability,
    ...okCitation,
  },
  {
    ruleKey: "FL-DNC",
    kind: "state_dnc",
    params: {},
    applicability: {
      states: ["FL"],
      callTypes: SOLICITATION,
      unlessRequested: { withinDays: REQUEST_VALID_DAYS },
      exemptions: ["florida_prior_or_existing_business_relationship"],
    },
    interpretationNote: requestNote,
    citationLabel: "Fla. Stat. § 501.059(4), (1)(k)",
    citationUrl: `${FL_STATUTES}/501.059`,
  },
];

const agencyChoice = { citationLabel: "Agency choice", citationUrl: null };

export const agencyWindowRule: PolicyRuleSeed = {
  ruleKey: "AG-WINDOW",
  kind: "calling_window",
  params: { start: "08:00", end: "21:00" },
  applicability: { states: "*" },
  ...agencyChoice,
};

// An agency interpretation, not a statutory rule. One policy with two checks,
// so the rules share a group and have their own keys.
const flConservative = {
  ruleGroup: "FL-CONSERVATIVE",
  applicability: { states: ["FL"], callTypes: SOLICITATION },
  interpretationNote:
    "Illustrative conservative reading; requires counsel review",
  citationLabel: "Fla. Stat. § 501.616(6), § 501.604, § 501.603(2), (11)",
  citationUrl: `${FL_STATUTES}/501.616`,
} satisfies Partial<PolicyRuleSeed>;

export const agencyARules: PolicyRuleSeed[] = [
  agencyWindowRule,
  {
    ...flConservative,
    ruleKey: "FL-CONSERVATIVE-HOURS",
    kind: "calling_window",
    params: { start: "08:00", end: "20:00" },
  },
  {
    ...flConservative,
    ruleKey: "FL-CONSERVATIVE-FREQ",
    kind: "frequency_cap",
    params: { max: 3, windowHours: 24, sameSubject: true },
  },
  {
    ruleKey: "AG-DAILY",
    kind: "daily_cap",
    params: { max: 2 },
    applicability: { states: "*" },
    ...agencyChoice,
  },
  {
    ruleKey: "AG-SUNDAY",
    kind: "day_restriction",
    params: { weekdays: [7] },
    applicability: { states: "*" },
    ...agencyChoice,
  },
];
