CREATE TABLE "demo_workspaces" (
	"id" uuid PRIMARY KEY NOT NULL,
	"agency_a_id" uuid NOT NULL,
	"agency_b_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"writes" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "demo_workspaces_agency_a_key" UNIQUE("agency_a_id"),
	CONSTRAINT "demo_workspaces_agency_b_key" UNIQUE("agency_b_id"),
	CONSTRAINT "demo_workspaces_agencies_check" CHECK ("demo_workspaces"."agency_a_id" <> "demo_workspaces"."agency_b_id"),
	CONSTRAINT "demo_workspaces_expiry_check" CHECK ("demo_workspaces"."expires_at" > "demo_workspaces"."created_at"),
	CONSTRAINT "demo_workspaces_writes_check" CHECK ("demo_workspaces"."writes" >= 0)
);
--> statement-breakpoint
ALTER TABLE "demo_workspaces" ADD CONSTRAINT "demo_workspaces_agency_a_id_organizations_id_fk" FOREIGN KEY ("agency_a_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_workspaces" ADD CONSTRAINT "demo_workspaces_agency_b_id_organizations_id_fk" FOREIGN KEY ("agency_b_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;