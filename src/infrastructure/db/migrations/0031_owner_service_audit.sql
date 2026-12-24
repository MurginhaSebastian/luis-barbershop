CREATE TABLE "owner_service_audits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"before" jsonb,
	"after" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "owner_service_audits" ADD CONSTRAINT "owner_service_audits_actor_id_barbers_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."barbers"("id") ON DELETE no action ON UPDATE no action;