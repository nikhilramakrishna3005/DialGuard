CREATE TABLE "call_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"phone_number_id" uuid,
	"requested_at" timestamp with time zone NOT NULL,
	"source" text NOT NULL,
	"processed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "call_requests_source_check" CHECK (length(trim("call_requests"."source")) > 0)
);
--> statement-breakpoint
ALTER TABLE "decisions" ADD COLUMN "message" text NOT NULL;--> statement-breakpoint
ALTER TABLE "decisions" ADD COLUMN "next_check_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "decisions" ADD COLUMN "problems" jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "call_requests" ADD CONSTRAINT "call_requests_contact_fk" FOREIGN KEY ("org_id","contact_id") REFERENCES "public"."contacts"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_requests" ADD CONSTRAINT "call_requests_contact_number_fk" FOREIGN KEY ("org_id","contact_id","phone_number_id") REFERENCES "public"."phone_numbers"("org_id","contact_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "call_requests_contact_idx" ON "call_requests" USING btree ("org_id","contact_id");--> statement-breakpoint
-- call_requests: append-only, like opt_outs.
CREATE TRIGGER call_requests_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON call_requests
  FOR EACH STATEMENT EXECUTE FUNCTION reject_statement();
