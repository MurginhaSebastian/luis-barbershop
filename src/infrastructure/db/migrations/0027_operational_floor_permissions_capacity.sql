CREATE TABLE "capacity_restrictions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"staff_id" uuid,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	CONSTRAINT "capacity_restrictions_valid_range" CHECK ("capacity_restrictions"."ends_at" > "capacity_restrictions"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "voided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "voided_by_staff_id" uuid;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "voided_reason" text;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "owner_alert_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "error_reported_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "error_reported_by_staff_id" uuid;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "error_report_reason" text;--> statement-breakpoint
ALTER TABLE "barbers" ADD COLUMN "allow_staff_void_active_cut" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "barbers" ADD COLUMN "allow_staff_delete_waiting" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "waiting_queue" ADD COLUMN "status" text DEFAULT 'WAITING' NOT NULL;--> statement-breakpoint
ALTER TABLE "waiting_queue" ADD COLUMN "voided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "waiting_queue" ADD COLUMN "voided_by_staff_id" uuid;--> statement-breakpoint
ALTER TABLE "waiting_queue" ADD COLUMN "voided_reason" text;--> statement-breakpoint
ALTER TABLE "waiting_queue" ADD COLUMN "owner_alert_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "capacity_restrictions" ADD CONSTRAINT "capacity_restrictions_staff_id_barbers_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."barbers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "capacity_restrictions_staff_range_idx" ON "capacity_restrictions" USING btree ("staff_id","starts_at","ends_at");--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_voided_by_staff_id_barbers_id_fk" FOREIGN KEY ("voided_by_staff_id") REFERENCES "public"."barbers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_error_reported_by_staff_id_barbers_id_fk" FOREIGN KEY ("error_reported_by_staff_id") REFERENCES "public"."barbers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiting_queue" ADD CONSTRAINT "waiting_queue_voided_by_staff_id_barbers_id_fk" FOREIGN KEY ("voided_by_staff_id") REFERENCES "public"."barbers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiting_queue" ADD CONSTRAINT "waiting_queue_status" CHECK ("waiting_queue"."status" in ('WAITING', 'CANCELLED'));