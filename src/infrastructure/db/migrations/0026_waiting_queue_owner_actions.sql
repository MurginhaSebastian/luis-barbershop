CREATE TABLE "waiting_queue" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"staff_id" uuid,
	"area" "staff_area" NOT NULL,
	"group_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" serial NOT NULL,
	"service_id" uuid,
	"duration_minutes" integer NOT NULL,
	"is_service_pending_definition" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "waiting_queue_positive_duration" CHECK ("waiting_queue"."duration_minutes" > 0),
	CONSTRAINT "waiting_queue_pending_service" CHECK ("waiting_queue"."is_service_pending_definition" = ("waiting_queue"."service_id" is null))
);
--> statement-breakpoint
CREATE TABLE "owner_actions" (
	"phone" text PRIMARY KEY NOT NULL,
	"preparation" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "waiting_queue" ADD CONSTRAINT "waiting_queue_staff_id_barbers_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."barbers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiting_queue" ADD CONSTRAINT "waiting_queue_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "waiting_queue_area_position_idx" ON "waiting_queue" USING btree ("area","position");