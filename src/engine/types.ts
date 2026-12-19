import { z } from "zod";

// Everything here is plain JSON (dates are ISO strings with an offset), so
// facts and policies can be stored in a decision and replayed unchanged.

const instant = z.iso.datetime({ offset: true });
export const instantSchema = instant;

export const basisSchema = z.enum([
  "requested",
  "existing_relationship",
  "cold",
  "unknown",
]);

/**
 * The prototype's modeled call subjects, not an industry or legal taxonomy.
 * Frequency caps count calls by subject, so free text would let a respelled
 * subject avoid them.
 */
export const subjectSchema = z.enum(["final_expense", "mortgage_protection"]);
export type Subject = z.infer<typeof subjectSchema>;

/**
 * What the engine needs to know about one call. Null means "unknown" or "not
 * recorded". Optional fields are not used, so a fact can't be left out by
 * accident.
 */
export const factsSchema = z
  .object({
    orgId: z.string().min(1),
    request: z.object({
      subject: subjectSchema,
      // The prototype covers consumer insurance solicitations only. Any other
      // call type is rejected instead of slipping past the solicitation rules.
      callType: z.literal("commercial_solicitation"),
      productLine: z.string().min(1).nullable(),
    }),
    rep: z.object({
      id: z.string().min(1),
      licensesKnown: z.boolean(),
      licenses: z.array(
        z.object({
          state: z.string(),
          lines: z.array(z.string()),
          status: z.enum(["active", "inactive"]),
          /** Last day the license is valid. */
          expiresOn: z.iso.date(),
        }),
      ),
    }),
    contact: z.object({
      id: z.string().min(1),
      /**
       * The seller this contact record, and its relationship dates, belong to.
       * Must be the calling organization.
       */
      orgId: z.string().min(1),
      state: z.string().regex(/^[A-Z]{2}$/),
      solicitationBasis: basisSchema,
      lastPurchaseAt: instant.nullable(),
      lastInquiryAt: instant.nullable(),
      relationshipTerminatedAt: instant.nullable(),
    }),
    phone: z.object({
      id: z.string().min(1),
      tzCandidates: z.array(z.string()).min(1),
      onStateDnc: z.boolean().nullable(),
    }),
    /**
     * Recorded requests for a call. The basis "requested" is only a label; the
     * rules need one of these. A null phoneNumberId covers all numbers.
     */
    callRequests: z.array(
      z.object({
        orgId: z.string().min(1),
        contactId: z.string().min(1),
        phoneNumberId: z.string().min(1).nullable(),
        requestedAt: instant,
        source: z.string().min(1),
      }),
    ),
    /** Every opt-out recorded for this contact. */
    optOuts: z.array(
      z.discriminatedUnion("scope", [
        z.object({ scope: z.literal("contact") }),
        z.object({
          scope: z.literal("number"),
          phoneNumberId: z.string().min(1),
        }),
      ]),
    ),
    /** Reserved and completed attempts on all of the contact's numbers. */
    attempts: z.array(
      z.object({
        phoneNumberId: z.string().min(1),
        subject: subjectSchema,
        effectiveAt: instant,
      }),
    ),
  });
export type Facts = z.infer<typeof factsSchema>;

export const exemptionSchema = z.enum([
  "insurance_license_in_scope",
  "federal_established_business_relationship",
  "oklahoma_existing_business_relationship",
  "florida_prior_or_existing_business_relationship",
]);
export type Exemption = z.infer<typeof exemptionSchema>;

const count = z.number().int().positive();

// strictObject: a condition the engine doesn't understand makes the rule
// malformed. It must never be ignored silently.
const applicabilitySchema = z.strictObject({
  states: z.union([
    z.literal("*"),
    z.array(z.string().regex(/^[A-Z]{2}$/)).min(1),
  ]),
  callTypes: z.array(z.literal("commercial_solicitation")).min(1).optional(),
  // The rule covers unsolicited calls only. Needs a recorded call request, not
  // the basis label, made within the given number of days. `true` means no
  // limit. Only statutory v3 used it, and it stays so v3 decisions can be
  // replayed.
  unlessRequested: z
    .union([z.literal(true), z.strictObject({ withinDays: count })])
    .optional(),
  exemptions: z.array(exemptionSchema).min(1).optional(),
});
export type Applicability = z.infer<typeof applicabilitySchema>;

const localTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const ruleBase = z.object({
  ruleKey: z.string().min(1),
  ruleGroup: z.string().nullable(),
  applicability: applicabilitySchema,
  interpretationNote: z.string().nullable(),
  citationLabel: z.string().min(1),
  citationUrl: z.string().nullable(),
});

export const ruleSchema = z.discriminatedUnion("kind", [
  ruleBase.extend({ kind: z.literal("opt_out"), params: z.strictObject({}) }),
  ruleBase.extend({
    kind: z.literal("calling_window"),
    params: z
      .strictObject({ start: localTime, end: localTime })
      .refine((p) => p.start < p.end, "start must be before end"),
  }),
  ruleBase.extend({
    kind: z.literal("frequency_cap"),
    params: z.strictObject({
      max: count,
      windowHours: count,
      sameSubject: z.boolean(),
    }),
  }),
  ruleBase.extend({
    kind: z.literal("daily_cap"),
    params: z.strictObject({ max: count }),
  }),
  ruleBase.extend({ kind: z.literal("state_dnc"), params: z.strictObject({}) }),
  ruleBase.extend({
    kind: z.literal("day_restriction"),
    // Luxon weekdays: 1 is Monday, 7 is Sunday.
    params: z.strictObject({
      weekdays: z.array(z.number().int().min(1).max(7)).min(1),
    }),
  }),
]);
export type Rule = z.infer<typeof ruleSchema>;
export type RuleParams = Rule["params"];

export const policySetSchema = z.object({
  id: z.string().min(1),
  orgId: z.string().nullable(),
  layer: z.enum(["mandatory", "statutory", "agency"]),
  version: z.number().int().nonnegative(),
  rules: z.array(z.unknown()).min(1),
});
export type Layer = z.infer<typeof policySetSchema>["layer"];

/**
 * The active policy sets, as loaded. Rules are untyped because they come from
 * jsonb columns; evaluate() validates each one.
 */
export type PolicySnapshot = { sets: z.infer<typeof policySetSchema>[] };

export type Outcome = "allowed" | "blocked" | "review_required";
export type CheckResult = "pass" | "fail" | "unknown";
export type ApplicabilityResult =
  | "applies"
  | "exempt"
  | "not_applicable"
  | "unknown";

export type Evidence = {
  ruleKey: string;
  ruleGroup: string | null;
  /** "coverage" is the engine's own entry about the contact's state. */
  kind: Rule["kind"] | "coverage";
  /** Null for coverage, which is versioned by ENGINE_VERSION. */
  layer: Layer | null;
  policySetId: string | null;
  policyVersion: number | null;
  applicability: ApplicabilityResult;
  applicabilityDetail: string;
  /** The exemption that removed the rule, or the one that is uncertain. */
  exemption: Exemption | "requested" | null;
  check: CheckResult;
  detail: string;
  /** This rule's contribution after combining applicability and check. */
  result: "pass" | "blocked" | "review" | "ignored";
  citation: { label: string; url: string | null };
  interpretationNote: string | null;
};

export type Evaluation = {
  engineVersion: string;
  effectiveAt: string;
  outcome: Outcome;
  /** One plain sentence for the rep. */
  message: string;
  /**
   * When the time-based rules are next expected to pass, given what is known
   * now. Not a promise that a call will be allowed: dialing then still needs a
   * full evaluation. Null when it can't be calculated reliably.
   */
  nextCheckAt: string | null;
  evidence: Evidence[];
  /** Invalid input or policy configuration. Any entry prevents "allowed". */
  problems: string[];
};
