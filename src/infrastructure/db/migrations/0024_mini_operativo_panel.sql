CREATE TABLE "staff_weekly_hours" (
	"barber_id" uuid PRIMARY KEY NOT NULL,
	"week" jsonb NOT NULL,
	CONSTRAINT "staff_weekly_hours_week_valid" CHECK (jsonb_typeof("staff_weekly_hours"."week") = 'array' AND jsonb_array_length("staff_weekly_hours"."week") = 7)
);
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "staff_weekly_hours" ADD CONSTRAINT "staff_weekly_hours_barber_id_barbers_id_fk" FOREIGN KEY ("barber_id") REFERENCES "public"."barbers"("id") ON DELETE cascade ON UPDATE no action;