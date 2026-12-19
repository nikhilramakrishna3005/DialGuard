import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type { Applicability, Evidence, RuleParams, Subject } from "../engine/types";

// Tenant isolation: parents expose unique (org_id, id), and children reference
// them with composite foreign keys. Rows that name both a contact and a phone
// number use (org_id, contact_id, phone_number_id), so the number must belong
// to that contact.
//
// Triggers (policy immutability, append-only tables) live in the hand-written
// migrations 0001, 0002 and 0004 in drizzle/, because Drizzle cannot express them.

export const solicitationBasis = pgEnum("solicitation_basis", [
  "requested",
  "existing_relationship",
  "cold",
  "unknown",
]);
export const licenseStatus = pgEnum("license_status", ["active", "inactive"]);
export const policyLayer = pgEnum("policy_layer", [
  "mandatory",
  "statutory",
  "agency",
]);
export const policyStatus = pgEnum("policy_status", [
  "draft",
  "active",
  "retired",
]);
export const ruleKind = pgEnum("rule_kind", [
  "opt_out",
  "calling_window",
  "frequency_cap",
  "daily_cap",
  "state_dnc",
  "day_restriction",
]);
export const optOutScope = pgEnum("opt_out_scope", ["contact", "number"]);
export const attemptStatus = pgEnum("attempt_status", [
  "reserved",
  "completed",
]);
export const decisionOutcome = pgEnum("decision_outcome", [
  "allowed",
  "blocked",
  "review_required",
]);

const id = () => uuid().primaryKey().defaultRandom();
const opSeq = () => bigint({ mode: "number" });
const instant = () => timestamp({ withTimezone: true, mode: "date" });
const processedAt = () =>
  instant()
    .notNull()
    .default(sql`clock_timestamp()`);

export const organizations = pgTable("organizations", {
  id: id(),
  name: text().notNull(),
});

// One visitor's private copy of both demo agencies. The id is in the visitor's
// signed cookie. Nothing about the visitor is stored.
export const demoWorkspaces = pgTable(
  "demo_workspaces",
  {
    id: uuid().primaryKey(),
    agencyAId: uuid()
      .notNull()
      .unique("demo_workspaces_agency_a_key")
      .references(() => organizations.id),
    agencyBId: uuid()
      .notNull()
      .unique("demo_workspaces_agency_b_key")
      .references(() => organizations.id),
    createdAt: processedAt(),
    expiresAt: instant().notNull(),
    // Write requests accepted so far, to bound storage.
    writes: integer().notNull().default(0),
  },
  (t) => [
    check("demo_workspaces_agencies_check", sql`${t.agencyAId} <> ${t.agencyBId}`),
    check("demo_workspaces_expiry_check", sql`${t.expiresAt} > ${t.createdAt}`),
    check("demo_workspaces_writes_check", sql`${t.writes} >= 0`),
  ],
);

export const reps = pgTable(
  "reps",
  {
    id: id(),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id),
    name: text().notNull(),
    // False means "we don't know", which is different from "has none".
    licensesKnown: boolean().notNull(),
  },
  (t) => [unique("reps_org_id_key").on(t.orgId, t.id)],
);

export const repLicenses = pgTable(
  "rep_licenses",
  {
    orgId: uuid().notNull(),
    repId: uuid().notNull(),
    state: text().notNull(),
    lines: text().array().notNull(),
    status: licenseStatus().notNull(),
    expiresOn: date({ mode: "string" }).notNull(),
  },
  (t) => [
    primaryKey({
      name: "rep_licenses_pkey",
      columns: [t.orgId, t.repId, t.state],
    }),
    foreignKey({
      name: "rep_licenses_rep_fk",
      columns: [t.orgId, t.repId],
      foreignColumns: [reps.orgId, reps.id],
    }),
    check("rep_licenses_state_check", sql`${t.state} ~ '^[A-Z]{2}$'`),
  ],
);

export const contacts = pgTable(
  "contacts",
  {
    id: id(),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id),
    name: text().notNull(),
    state: text().notNull(),
    solicitationBasis: solicitationBasis().notNull(),
    lastPurchaseAt: instant(),
    lastInquiryAt: instant(),
    // Null means no termination is recorded.
    relationshipTerminatedAt: instant(),
    // Last operation number. Taken under SELECT ... FOR UPDATE on this row.
    opSeq: opSeq().notNull().default(0),
  },
  (t) => [
    unique("contacts_org_id_key").on(t.orgId, t.id),
    check("contacts_state_check", sql`${t.state} ~ '^[A-Z]{2}$'`),
    check("contacts_op_seq_check", sql`${t.opSeq} >= 0`),
  ],
);

export const phoneNumbers = pgTable(
  "phone_numbers",
  {
    id: id(),
    orgId: uuid().notNull(),
    contactId: uuid().notNull(),
    e164: text().notNull(),
    tzCandidates: text().array().notNull(),
    // Null means the state list status is unknown.
    onStateDnc: boolean(),
  },
  (t) => [
    unique("phone_numbers_org_id_key").on(t.orgId, t.id),
    unique("phone_numbers_org_contact_id_key").on(t.orgId, t.contactId, t.id),
    unique("phone_numbers_org_e164_key").on(t.orgId, t.e164),
    foreignKey({
      name: "phone_numbers_contact_fk",
      columns: [t.orgId, t.contactId],
      foreignColumns: [contacts.orgId, contacts.id],
    }),
    check("phone_numbers_e164_check", sql`${t.e164} ~ '^\\+[1-9][0-9]{6,14}$'`),
    check("phone_numbers_tz_check", sql`cardinality(${t.tzCandidates}) > 0`),
  ],
);

export const policySets = pgTable(
  "policy_sets",
  {
    id: id(),
    // Null for global sets (mandatory and statutory layers).
    orgId: uuid().references(() => organizations.id),
    layer: policyLayer().notNull(),
    version: integer().notNull(),
    status: policyStatus().notNull().default("draft"),
    // Both timestamps are set by the lifecycle trigger.
    activatedAt: instant(),
    retiredAt: instant(),
  },
  (t) => [
    // NULLS NOT DISTINCT makes this apply to global sets as well.
    unique("policy_sets_scope_version_key")
      .on(t.orgId, t.layer, t.version)
      .nullsNotDistinct(),
    uniqueIndex("policy_sets_one_active_org_idx")
      .on(t.orgId, t.layer)
      .where(sql`${t.status} = 'active' and ${t.orgId} is not null`),
    uniqueIndex("policy_sets_one_active_global_idx")
      .on(t.layer)
      .where(sql`${t.status} = 'active' and ${t.orgId} is null`),
    check(
      "policy_sets_scope_check",
      sql`(${t.layer} = 'agency') = (${t.orgId} is not null)`,
    ),
    check("policy_sets_version_check", sql`${t.version} >= 0`),
    check(
      "policy_sets_lifecycle_check",
      sql`(${t.activatedAt} is not null) = (${t.status} <> 'draft') and (${t.retiredAt} is not null) = (${t.status} = 'retired')`,
    ),
  ],
);

export const policyRules = pgTable(
  "policy_rules",
  {
    id: id(),
    policySetId: uuid()
      .notNull()
      .references(() => policySets.id),
    // Stable identifier, unique within a set. Checked when the set is activated.
    ruleKey: text().notNull(),
    // Classification shared by rules that express one policy, or null.
    ruleGroup: text(),
    kind: ruleKind().notNull(),
    params: jsonb().$type<RuleParams>().notNull(),
    applicability: jsonb().$type<Applicability>().notNull(),
    interpretationNote: text(),
    citationLabel: text().notNull(),
    // Null for agency choices that have no external source.
    citationUrl: text(),
  },
  (t) => [
    // Kept for Agency A's v1, which used one key for two kinds of rule. The
    // activation trigger applies the stricter rule: one key, one row.
    unique("policy_rules_set_key_kind_key").on(t.policySetId, t.ruleKey, t.kind),
  ],
);

export const optOuts = pgTable(
  "opt_outs",
  {
    id: id(),
    orgId: uuid().notNull(),
    contactId: uuid().notNull(),
    phoneNumberId: uuid(),
    scope: optOutScope().notNull(),
    recordedByRepId: uuid().notNull(),
    opSeq: opSeq().notNull(),
    processedAt: processedAt(),
    source: text().notNull(),
  },
  (t) => [
    foreignKey({
      name: "opt_outs_contact_fk",
      columns: [t.orgId, t.contactId],
      foreignColumns: [contacts.orgId, contacts.id],
    }),
    foreignKey({
      name: "opt_outs_contact_number_fk",
      columns: [t.orgId, t.contactId, t.phoneNumberId],
      foreignColumns: [
        phoneNumbers.orgId,
        phoneNumbers.contactId,
        phoneNumbers.id,
      ],
    }),
    foreignKey({
      name: "opt_outs_rep_fk",
      columns: [t.orgId, t.recordedByRepId],
      foreignColumns: [reps.orgId, reps.id],
    }),
    uniqueIndex("opt_outs_contact_scope_idx")
      .on(t.orgId, t.contactId)
      .where(sql`${t.scope} = 'contact'`),
    uniqueIndex("opt_outs_number_scope_idx")
      .on(t.orgId, t.phoneNumberId)
      .where(sql`${t.scope} = 'number'`),
    unique("opt_outs_contact_op_seq_key").on(t.orgId, t.contactId, t.opSeq),
    check(
      "opt_outs_scope_check",
      sql`(${t.scope} = 'number') = (${t.phoneNumberId} is not null)`,
    ),
    check("opt_outs_op_seq_check", sql`${t.opSeq} > 0`),
  ],
);

// Evidence that a contact asked this seller for a call. Append-only. A null
// phone number covers all of the contact's numbers.
export const callRequests = pgTable(
  "call_requests",
  {
    id: id(),
    orgId: uuid().notNull(),
    contactId: uuid().notNull(),
    phoneNumberId: uuid(),
    requestedAt: instant().notNull(),
    source: text().notNull(),
    processedAt: processedAt(),
  },
  (t) => [
    foreignKey({
      name: "call_requests_contact_fk",
      columns: [t.orgId, t.contactId],
      foreignColumns: [contacts.orgId, contacts.id],
    }),
    foreignKey({
      name: "call_requests_contact_number_fk",
      columns: [t.orgId, t.contactId, t.phoneNumberId],
      foreignColumns: [
        phoneNumbers.orgId,
        phoneNumbers.contactId,
        phoneNumbers.id,
      ],
    }),
    index("call_requests_contact_idx").on(t.orgId, t.contactId),
    check("call_requests_source_check", sql`length(trim(${t.source})) > 0`),
  ],
);

export const callAttempts = pgTable(
  "call_attempts",
  {
    id: id(),
    orgId: uuid().notNull(),
    repId: uuid().notNull(),
    contactId: uuid().notNull(),
    phoneNumberId: uuid().notNull(),
    subject: text().$type<Subject>().notNull(),
    callType: text().notNull(),
    productLine: text(),
    status: attemptStatus().notNull().default("reserved"),
    opSeq: opSeq().notNull(),
    // The time rules are evaluated against. processed_at is the server's clock.
    effectiveAt: instant().notNull(),
    processedAt: processedAt(),
  },
  (t) => [
    foreignKey({
      name: "call_attempts_rep_fk",
      columns: [t.orgId, t.repId],
      foreignColumns: [reps.orgId, reps.id],
    }),
    foreignKey({
      name: "call_attempts_contact_fk",
      columns: [t.orgId, t.contactId],
      foreignColumns: [contacts.orgId, contacts.id],
    }),
    foreignKey({
      name: "call_attempts_contact_number_fk",
      columns: [t.orgId, t.contactId, t.phoneNumberId],
      foreignColumns: [
        phoneNumbers.orgId,
        phoneNumbers.contactId,
        phoneNumbers.id,
      ],
    }),
    // Target for decisions.attempt_id.
    unique("call_attempts_target_key").on(
      t.orgId,
      t.contactId,
      t.phoneNumberId,
      t.id,
    ),
    unique("call_attempts_contact_op_seq_key").on(
      t.orgId,
      t.contactId,
      t.opSeq,
    ),
    // Rolling-window and daily counts across all of a contact's numbers.
    index("call_attempts_contact_effective_idx").on(
      t.orgId,
      t.contactId,
      t.effectiveAt,
    ),
    check("call_attempts_op_seq_check", sql`${t.opSeq} > 0`),
  ],
);

export const decisions = pgTable(
  "decisions",
  {
    id: id(),
    orgId: uuid().notNull(),
    repId: uuid().notNull(),
    contactId: uuid().notNull(),
    phoneNumberId: uuid().notNull(),
    opSeq: opSeq().notNull(),
    effectiveAt: instant().notNull(),
    processedAt: processedAt(),
    // True when the caller chose effective_at. Such a decision says nothing
    // about calling now.
    timeSimulated: boolean().notNull(),
    outcome: decisionOutcome().notNull(),
    engineVersion: text().notNull(),
    policySnapshot: jsonb().notNull(),
    inputSnapshot: jsonb().notNull(),
    evidence: jsonb().$type<Evidence[]>().notNull(),
    // The rest of the evaluation, so a retry can return it without recomputing.
    message: text().notNull(),
    nextCheckAt: instant(),
    problems: jsonb().$type<string[]>().notNull(),
    attemptId: uuid(),
    idempotencyKey: text().notNull(),
  },
  (t) => [
    unique("decisions_org_id_key").on(t.orgId, t.id),
    foreignKey({
      name: "decisions_rep_fk",
      columns: [t.orgId, t.repId],
      foreignColumns: [reps.orgId, reps.id],
    }),
    foreignKey({
      name: "decisions_contact_fk",
      columns: [t.orgId, t.contactId],
      foreignColumns: [contacts.orgId, contacts.id],
    }),
    foreignKey({
      name: "decisions_contact_number_fk",
      columns: [t.orgId, t.contactId, t.phoneNumberId],
      foreignColumns: [
        phoneNumbers.orgId,
        phoneNumbers.contactId,
        phoneNumbers.id,
      ],
    }),
    foreignKey({
      name: "decisions_attempt_fk",
      columns: [t.orgId, t.contactId, t.phoneNumberId, t.attemptId],
      foreignColumns: [
        callAttempts.orgId,
        callAttempts.contactId,
        callAttempts.phoneNumberId,
        callAttempts.id,
      ],
    }),
    unique("decisions_attempt_key").on(t.attemptId),
    unique("decisions_org_idempotency_key").on(t.orgId, t.idempotencyKey),
    // Also serves contact history, newest first.
    unique("decisions_contact_op_seq_key").on(t.orgId, t.contactId, t.opSeq),
    index("decisions_org_processed_idx").on(t.orgId, t.processedAt),
    // Blocked and review_required decisions never reserve an attempt.
    check(
      "decisions_attempt_check",
      sql`(${t.outcome} = 'allowed') = (${t.attemptId} is not null)`,
    ),
    check(
      "decisions_time_simulated_check",
      sql`${t.timeSimulated} or ${t.effectiveAt} = ${t.processedAt}`,
    ),
    check("decisions_op_seq_check", sql`${t.opSeq} > 0`),
  ],
);

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    orgId: uuid().notNull(),
    key: text().notNull(),
    requestHash: text().notNull(),
    decisionId: uuid().notNull(),
    createdAt: processedAt(),
  },
  (t) => [
    primaryKey({ name: "idempotency_keys_pkey", columns: [t.orgId, t.key] }),
    foreignKey({
      name: "idempotency_keys_decision_fk",
      columns: [t.orgId, t.decisionId],
      foreignColumns: [decisions.orgId, decisions.id],
    }),
  ],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: id(),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id),
    contactId: uuid(),
    actorRepId: uuid().notNull(),
    type: text().notNull(),
    opSeq: opSeq(),
    payload: jsonb().notNull(),
    processedAt: processedAt(),
  },
  (t) => [
    foreignKey({
      name: "audit_events_contact_fk",
      columns: [t.orgId, t.contactId],
      foreignColumns: [contacts.orgId, contacts.id],
    }),
    foreignKey({
      name: "audit_events_actor_fk",
      columns: [t.orgId, t.actorRepId],
      foreignColumns: [reps.orgId, reps.id],
    }),
    index("audit_events_org_processed_idx").on(t.orgId, t.processedAt),
    index("audit_events_contact_op_seq_idx").on(
      t.orgId,
      t.contactId,
      t.opSeq,
    ),
    check("audit_events_op_seq_check", sql`${t.opSeq} > 0`),
  ],
);
