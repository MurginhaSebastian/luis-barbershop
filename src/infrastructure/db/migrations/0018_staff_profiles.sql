CREATE TYPE "public"."staff_area" AS ENUM('BARBERIA', 'SPA');--> statement-breakpoint
CREATE TYPE "public"."staff_role" AS ENUM('OWNER', 'STAFF');--> statement-breakpoint
ALTER TABLE "barbers" ADD COLUMN "slug" text;--> statement-breakpoint
ALTER TABLE "barbers" ADD COLUMN "role" "staff_role" GENERATED ALWAYS AS (CASE WHEN is_owner THEN 'OWNER'::staff_role ELSE 'STAFF'::staff_role END) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "barbers" ADD COLUMN "area" "staff_area" GENERATED ALWAYS AS (CASE WHEN areas[1] = 'spa' THEN 'SPA'::staff_area ELSE 'BARBERIA'::staff_area END) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "barbers" ADD COLUMN "pin_hash" text;--> statement-breakpoint
ALTER TABLE "barbers" ADD COLUMN "failed_pin_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "barbers" ADD COLUMN "locked_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "barbers" ADD COLUMN "permanently_locked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "barbers" ADD COLUMN "token_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "barbers" ADD COLUMN "pin_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "barbers" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "barbers" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "barbers" ADD CONSTRAINT "barbers_slug_unique" UNIQUE("slug");