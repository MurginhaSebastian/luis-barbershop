CREATE TYPE "public"."appointment_source" AS ENUM('LEGACY', 'WHATSAPP', 'PANEL', 'WALK_IN');--> statement-breakpoint
-- Reemplazar el tipo permite usar el estado nuevo en índices dentro de la misma transacción.
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_no_overlap";--> statement-breakpoint
ALTER TABLE "appointments" ALTER COLUMN "status" DROP DEFAULT;--> statement-breakpoint
ALTER TYPE "public"."appointment_status" RENAME TO "appointment_status_previous";--> statement-breakpoint
CREATE TYPE "public"."appointment_status" AS ENUM ('PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW', 'EXPIRED', 'AT_RISK', 'IN_PROGRESS');--> statement-breakpoint
ALTER TABLE "appointments" ALTER COLUMN "status" TYPE "public"."appointment_status" USING ("status"::text::"public"."appointment_status");--> statement-breakpoint
ALTER TABLE "appointments" ALTER COLUMN "status" SET DEFAULT 'PENDING';--> statement-breakpoint
DROP TYPE "public"."appointment_status_previous";--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_no_overlap"
  EXCLUDE USING gist ("barber_id" WITH =, tstzrange("starts_at", "ends_at", '[)') WITH &&)
  WHERE ("status" IN ('PENDING', 'CONFIRMED', 'IN_PROGRESS'));--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "source" "appointment_source" DEFAULT 'LEGACY' NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "created_by_staff_id" uuid;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "completed_by_staff_id" uuid;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "short_duration_flag" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_created_by_staff_id_barbers_id_fk" FOREIGN KEY ("created_by_staff_id") REFERENCES "public"."barbers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_completed_by_staff_id_barbers_id_fk" FOREIGN KEY ("completed_by_staff_id") REFERENCES "public"."barbers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "appointments_one_in_chair_idx" ON "appointments" USING btree ("barber_id") WHERE "appointments"."status" = 'IN_PROGRESS';
