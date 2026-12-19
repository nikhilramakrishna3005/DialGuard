CREATE TYPE "public"."attempt_status" AS ENUM('reserved', 'completed');--> statement-breakpoint
CREATE TYPE "public"."decision_outcome" AS ENUM('allowed', 'blocked', 'review_required');--> statement-breakpoint
CREATE TYPE "public"."license_status" AS ENUM('active', 'inactive');--> statement-breakpoint
CREATE TYPE "public"."opt_out_scope" AS ENUM('contact', 'number');--> statement-breakpoint
CREATE TYPE "public"."policy_layer" AS ENUM('mandatory', 'statutory', 'agency');--> statement-breakpoint
CREATE TYPE "public"."policy_status" AS ENUM('draft', 'active', 'retired');--> statement-breakpoint
CREATE TYPE "public"."rule_kind" AS ENUM('opt_out', 'calling_window', 'frequency_cap', 'daily_cap', 'state_dnc', 'day_restriction');--> statement-breakpoint
CREATE TYPE "public"."solicitation_basis" AS ENUM('requested', 'existing_relationship', 'cold', 'unknown');--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"contact_id" uuid,
	"actor_rep_id" uuid NOT NULL,
	"type" text NOT NULL,
	"op_seq" bigint,
	"payload" jsonb NOT NULL,
	"processed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "audit_events_op_seq_check" CHECK ("audit_events"."op_seq" > 0)
);
--> statement-breakpoint
CREATE TABLE "call_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"rep_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"phone_number_id" uuid NOT NULL,
	"subject" text NOT NULL,
	"call_type" text NOT NULL,
	"product_line" text,
	"status" "attempt_status" DEFAULT 'reserved' NOT NULL,
	"op_seq" bigint NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	"processed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "call_attempts_target_key" UNIQUE("org_id","contact_id","phone_number_id","id"),
	CONSTRAINT "call_attempts_contact_op_seq_key" UNIQUE("org_id","contact_id","op_seq"),
	CONSTRAINT "call_attempts_op_seq_check" CHECK ("call_attempts"."op_seq" > 0)
);
--> statement-breakpoint
CREATE TABLE "contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"state" text NOT NULL,
	"solicitation_basis" "solicitation_basis" NOT NULL,
	"last_purchase_at" timestamp with time zone,
	"last_inquiry_at" timestamp with time zone,
	"op_seq" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "contacts_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "contacts_state_check" CHECK ("contacts"."state" ~ '^[A-Z]{2}$'),
	CONSTRAINT "contacts_op_seq_check" CHECK ("contacts"."op_seq" >= 0)
);
--> statement-breakpoint
CREATE TABLE "decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"rep_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"phone_number_id" uuid NOT NULL,
	"op_seq" bigint NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	"processed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"outcome" "decision_outcome" NOT NULL,
	"engine_version" text NOT NULL,
	"policy_snapshot" jsonb NOT NULL,
	"input_snapshot" jsonb NOT NULL,
	"evidence" jsonb NOT NULL,
	"attempt_id" uuid,
	"idempotency_key" text NOT NULL,
	CONSTRAINT "decisions_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "decisions_attempt_key" UNIQUE("attempt_id"),
	CONSTRAINT "decisions_org_idempotency_key" UNIQUE("org_id","idempotency_key"),
	CONSTRAINT "decisions_contact_op_seq_key" UNIQUE("org_id","contact_id","op_seq"),
	CONSTRAINT "decisions_attempt_check" CHECK (("decisions"."outcome" = 'allowed') = ("decisions"."attempt_id" is not null)),
	CONSTRAINT "decisions_op_seq_check" CHECK ("decisions"."op_seq" > 0)
);
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"org_id" uuid NOT NULL,
	"key" text NOT NULL,
	"request_hash" text NOT NULL,
	"decision_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY("org_id","key")
);
--> statement-breakpoint
CREATE TABLE "opt_outs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"phone_number_id" uuid,
	"scope" "opt_out_scope" NOT NULL,
	"recorded_by_rep_id" uuid NOT NULL,
	"op_seq" bigint NOT NULL,
	"processed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "opt_outs_contact_op_seq_key" UNIQUE("org_id","contact_id","op_seq"),
	CONSTRAINT "opt_outs_scope_check" CHECK (("opt_outs"."scope" = 'number') = ("opt_outs"."phone_number_id" is not null)),
	CONSTRAINT "opt_outs_op_seq_check" CHECK ("opt_outs"."op_seq" > 0)
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "phone_numbers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"e164" text NOT NULL,
	"tz_candidates" text[] NOT NULL,
	"on_state_dnc" boolean,
	CONSTRAINT "phone_numbers_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "phone_numbers_org_contact_id_key" UNIQUE("org_id","contact_id","id"),
	CONSTRAINT "phone_numbers_org_e164_key" UNIQUE("org_id","e164"),
	CONSTRAINT "phone_numbers_e164_check" CHECK ("phone_numbers"."e164" ~ '^\+[1-9][0-9]{6,14}$'),
	CONSTRAINT "phone_numbers_tz_check" CHECK (cardinality("phone_numbers"."tz_candidates") > 0)
);
--> statement-breakpoint
CREATE TABLE "policy_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"policy_set_id" uuid NOT NULL,
	"rule_key" text NOT NULL,
	"kind" "rule_kind" NOT NULL,
	"params" jsonb NOT NULL,
	"applicability" jsonb NOT NULL,
	"interpretation_note" text,
	"citation_label" text NOT NULL,
	"citation_url" text,
	CONSTRAINT "policy_rules_set_key_kind_key" UNIQUE("policy_set_id","rule_key","kind")
);
--> statement-breakpoint
CREATE TABLE "policy_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid,
	"layer" "policy_layer" NOT NULL,
	"version" integer NOT NULL,
	"status" "policy_status" DEFAULT 'draft' NOT NULL,
	"activated_at" timestamp with time zone,
	"retired_at" timestamp with time zone,
	CONSTRAINT "policy_sets_scope_version_key" UNIQUE NULLS NOT DISTINCT("org_id","layer","version"),
	CONSTRAINT "policy_sets_scope_check" CHECK (("policy_sets"."layer" = 'agency') = ("policy_sets"."org_id" is not null)),
	CONSTRAINT "policy_sets_version_check" CHECK ("policy_sets"."version" >= 0),
	CONSTRAINT "policy_sets_lifecycle_check" CHECK (("policy_sets"."activated_at" is not null) = ("policy_sets"."status" <> 'draft') and ("policy_sets"."retired_at" is not null) = ("policy_sets"."status" = 'retired'))
);
--> statement-breakpoint
CREATE TABLE "rep_licenses" (
	"org_id" uuid NOT NULL,
	"rep_id" uuid NOT NULL,
	"state" text NOT NULL,
	"lines" text[] NOT NULL,
	"status" "license_status" NOT NULL,
	"expires_on" date NOT NULL,
	CONSTRAINT "rep_licenses_pkey" PRIMARY KEY("org_id","rep_id","state"),
	CONSTRAINT "rep_licenses_state_check" CHECK ("rep_licenses"."state" ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
CREATE TABLE "reps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"licenses_known" boolean NOT NULL,
	CONSTRAINT "reps_org_id_key" UNIQUE("org_id","id")
);
--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_contact_fk" FOREIGN KEY ("org_id","contact_id") REFERENCES "public"."contacts"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_fk" FOREIGN KEY ("org_id","actor_rep_id") REFERENCES "public"."reps"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_attempts" ADD CONSTRAINT "call_attempts_rep_fk" FOREIGN KEY ("org_id","rep_id") REFERENCES "public"."reps"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_attempts" ADD CONSTRAINT "call_attempts_contact_fk" FOREIGN KEY ("org_id","contact_id") REFERENCES "public"."contacts"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_attempts" ADD CONSTRAINT "call_attempts_contact_number_fk" FOREIGN KEY ("org_id","contact_id","phone_number_id") REFERENCES "public"."phone_numbers"("org_id","contact_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decisions" ADD CONSTRAINT "decisions_rep_fk" FOREIGN KEY ("org_id","rep_id") REFERENCES "public"."reps"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decisions" ADD CONSTRAINT "decisions_contact_fk" FOREIGN KEY ("org_id","contact_id") REFERENCES "public"."contacts"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decisions" ADD CONSTRAINT "decisions_contact_number_fk" FOREIGN KEY ("org_id","contact_id","phone_number_id") REFERENCES "public"."phone_numbers"("org_id","contact_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decisions" ADD CONSTRAINT "decisions_attempt_fk" FOREIGN KEY ("org_id","contact_id","phone_number_id","attempt_id") REFERENCES "public"."call_attempts"("org_id","contact_id","phone_number_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_decision_fk" FOREIGN KEY ("org_id","decision_id") REFERENCES "public"."decisions"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opt_outs" ADD CONSTRAINT "opt_outs_contact_fk" FOREIGN KEY ("org_id","contact_id") REFERENCES "public"."contacts"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opt_outs" ADD CONSTRAINT "opt_outs_contact_number_fk" FOREIGN KEY ("org_id","contact_id","phone_number_id") REFERENCES "public"."phone_numbers"("org_id","contact_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opt_outs" ADD CONSTRAINT "opt_outs_rep_fk" FOREIGN KEY ("org_id","recorded_by_rep_id") REFERENCES "public"."reps"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phone_numbers" ADD CONSTRAINT "phone_numbers_contact_fk" FOREIGN KEY ("org_id","contact_id") REFERENCES "public"."contacts"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_rules" ADD CONSTRAINT "policy_rules_policy_set_id_policy_sets_id_fk" FOREIGN KEY ("policy_set_id") REFERENCES "public"."policy_sets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_sets" ADD CONSTRAINT "policy_sets_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rep_licenses" ADD CONSTRAINT "rep_licenses_rep_fk" FOREIGN KEY ("org_id","rep_id") REFERENCES "public"."reps"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reps" ADD CONSTRAINT "reps_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_events_org_processed_idx" ON "audit_events" USING btree ("org_id","processed_at");--> statement-breakpoint
CREATE INDEX "audit_events_contact_op_seq_idx" ON "audit_events" USING btree ("org_id","contact_id","op_seq");--> statement-breakpoint
CREATE INDEX "call_attempts_contact_effective_idx" ON "call_attempts" USING btree ("org_id","contact_id","effective_at");--> statement-breakpoint
CREATE INDEX "decisions_org_processed_idx" ON "decisions" USING btree ("org_id","processed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "opt_outs_contact_scope_idx" ON "opt_outs" USING btree ("org_id","contact_id") WHERE "opt_outs"."scope" = 'contact';--> statement-breakpoint
CREATE UNIQUE INDEX "opt_outs_number_scope_idx" ON "opt_outs" USING btree ("org_id","phone_number_id") WHERE "opt_outs"."scope" = 'number';--> statement-breakpoint
CREATE UNIQUE INDEX "policy_sets_one_active_org_idx" ON "policy_sets" USING btree ("org_id","layer") WHERE "policy_sets"."status" = 'active' and "policy_sets"."org_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "policy_sets_one_active_global_idx" ON "policy_sets" USING btree ("layer") WHERE "policy_sets"."status" = 'active' and "policy_sets"."org_id" is null;