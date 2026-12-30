CREATE TYPE "public"."cash_session_status" AS ENUM('OPEN', 'CLOSED');--> statement-breakpoint
CREATE TYPE "public"."compensation_bonus_mode" AS ENUM('NONE', 'TIER_FIXED_BONUS', 'PER_EXTRA_UNIT', 'PERCENT_ON_EXCESS');--> statement-breakpoint
CREATE TYPE "public"."compensation_goal_metric" AS ENUM('CONCILED_REVENUE', 'QUALIFYING_SERVICES_COUNT');--> statement-breakpoint
CREATE TYPE "public"."compensation_scheme" AS ENUM('FIXED_ONLY', 'FIXED_PLUS_GOAL_BONUS', 'FIXED_PLUS_PERCENTAGE', 'PERCENTAGE_ONLY', 'CHAIR_OR_ROOM_RENT');--> statement-breakpoint
CREATE TYPE "public"."payment_method" AS ENUM('YAPE', 'TRANSFER', 'CASH');--> statement-breakpoint
CREATE TYPE "public"."payment_validation_status" AS ENUM('VERIFIED', 'PENDING_VALIDATION', 'DISPUTED');--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid NOT NULL,
	"action" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cash_expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cash_session_id" uuid NOT NULL,
	"amount_cents" integer NOT NULL,
	"description" text NOT NULL,
	"created_by_staff_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_expenses_amount" CHECK ("cash_expenses"."amount_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "cash_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" "cash_session_status" DEFAULT 'OPEN' NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"opened_by_staff_id" uuid NOT NULL,
	"opening_amount_cents" integer NOT NULL,
	"expected_amount_cents" integer,
	"counted_amount_cents" integer,
	"difference_cents" integer GENERATED ALWAYS AS (counted_amount_cents - expected_amount_cents) STORED,
	"closed_at" timestamp with time zone,
	"closed_by_staff_id" uuid,
	CONSTRAINT "cash_sessions_amounts" CHECK ("cash_sessions"."opening_amount_cents" >= 0 and "cash_sessions"."counted_amount_cents" >= 0),
	CONSTRAINT "cash_sessions_closure" CHECK (("cash_sessions"."status" = 'OPEN' and "cash_sessions"."closed_at" is null and "cash_sessions"."closed_by_staff_id" is null and "cash_sessions"."counted_amount_cents" is null) or ("cash_sessions"."status" = 'CLOSED' and "cash_sessions"."closed_at" >= "cash_sessions"."opened_at" and "cash_sessions"."closed_at" is not null and "cash_sessions"."closed_by_staff_id" is not null and "cash_sessions"."expected_amount_cents" is not null and "cash_sessions"."counted_amount_cents" is not null))
);
--> statement-breakpoint
CREATE TABLE "service_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"appointment_id" uuid NOT NULL,
	"service_id" uuid,
	"service_name_snapshot" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"counts_for_goal_snapshot" boolean NOT NULL,
	"method" "payment_method" NOT NULL,
	"validation_status" "payment_validation_status" DEFAULT 'PENDING_VALIDATION' NOT NULL,
	"collected_by_staff_id" uuid NOT NULL,
	"validated_by_staff_id" uuid,
	"validated_at" timestamp with time zone,
	"cash_session_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_payments_amount" CHECK ("service_payments"."amount_cents" >= 0),
	CONSTRAINT "service_payments_validation" CHECK (("service_payments"."validated_by_staff_id" is null) = ("service_payments"."validated_at" is null) and ("service_payments"."validation_status" <> 'VERIFIED' or "service_payments"."validated_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "staff_compensation_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"staff_id" uuid NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date,
	"scheme_type" "compensation_scheme" NOT NULL,
	"pay_period" text NOT NULL,
	"base_amount_cents" integer NOT NULL,
	"goal_metric" "compensation_goal_metric" NOT NULL,
	"goal_bonus_mode" "compensation_bonus_mode" NOT NULL,
	"goal_tiers" jsonb NOT NULL,
	"apply_retroactive" boolean DEFAULT false NOT NULL,
	"service_commission_pct" numeric(5, 2) NOT NULL,
	"product_commission_pct" numeric(5, 2) NOT NULL,
	"show_goal_progress_to_staff" boolean DEFAULT false NOT NULL,
	"created_by_staff_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"notes" text,
	CONSTRAINT "staff_compensation_rules_dates" CHECK ("staff_compensation_rules"."effective_to" is null or "staff_compensation_rules"."effective_to" > "staff_compensation_rules"."effective_from"),
	CONSTRAINT "staff_compensation_rules_amount" CHECK ("staff_compensation_rules"."base_amount_cents" >= 0),
	CONSTRAINT "staff_compensation_rules_commissions" CHECK ("staff_compensation_rules"."service_commission_pct" between 0 and 100 and "staff_compensation_rules"."product_commission_pct" between 0 and 100),
	CONSTRAINT "staff_compensation_rules_tiers" CHECK (jsonb_typeof("staff_compensation_rules"."goal_tiers") = 'array'),
	CONSTRAINT "staff_compensation_rules_pay_period" CHECK (length(trim("staff_compensation_rules"."pay_period")) > 0)
);
--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "counts_for_goal" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_barbers_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."barbers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_expenses" ADD CONSTRAINT "cash_expenses_cash_session_id_cash_sessions_id_fk" FOREIGN KEY ("cash_session_id") REFERENCES "public"."cash_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_expenses" ADD CONSTRAINT "cash_expenses_created_by_staff_id_barbers_id_fk" FOREIGN KEY ("created_by_staff_id") REFERENCES "public"."barbers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_sessions" ADD CONSTRAINT "cash_sessions_opened_by_staff_id_barbers_id_fk" FOREIGN KEY ("opened_by_staff_id") REFERENCES "public"."barbers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_sessions" ADD CONSTRAINT "cash_sessions_closed_by_staff_id_barbers_id_fk" FOREIGN KEY ("closed_by_staff_id") REFERENCES "public"."barbers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_payments" ADD CONSTRAINT "service_payments_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_payments" ADD CONSTRAINT "service_payments_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_payments" ADD CONSTRAINT "service_payments_collected_by_staff_id_barbers_id_fk" FOREIGN KEY ("collected_by_staff_id") REFERENCES "public"."barbers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_payments" ADD CONSTRAINT "service_payments_validated_by_staff_id_barbers_id_fk" FOREIGN KEY ("validated_by_staff_id") REFERENCES "public"."barbers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_payments" ADD CONSTRAINT "service_payments_cash_session_id_cash_sessions_id_fk" FOREIGN KEY ("cash_session_id") REFERENCES "public"."cash_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_compensation_rules" ADD CONSTRAINT "staff_compensation_rules_staff_id_barbers_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."barbers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_compensation_rules" ADD CONSTRAINT "staff_compensation_rules_created_by_staff_id_barbers_id_fk" FOREIGN KEY ("created_by_staff_id") REFERENCES "public"."barbers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_logs_subject_idx" ON "audit_logs" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "cash_expenses_session_idx" ON "cash_expenses" USING btree ("cash_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_sessions_one_open_idx" ON "cash_sessions" USING btree ("status") WHERE "cash_sessions"."status" = 'OPEN';--> statement-breakpoint
CREATE INDEX "service_payments_appointment_idx" ON "service_payments" USING btree ("appointment_id");--> statement-breakpoint
CREATE INDEX "service_payments_cash_session_idx" ON "service_payments" USING btree ("cash_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "staff_compensation_rules_start_idx" ON "staff_compensation_rules" USING btree ("staff_id","effective_from");--> statement-breakpoint
ALTER TABLE "staff_compensation_rules" ADD CONSTRAINT "staff_compensation_rules_no_overlap"
  EXCLUDE USING gist (staff_id WITH =, daterange(effective_from, effective_to, '[)') WITH &&);
--> statement-breakpoint
CREATE FUNCTION require_cash_expense_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM barbers WHERE id = NEW.created_by_staff_id AND role = 'OWNER' AND active) THEN
    RAISE EXCEPTION 'Solo OWNER puede registrar gastos';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER cash_expenses_owner_only BEFORE INSERT OR UPDATE ON cash_expenses
  FOR EACH ROW EXECUTE FUNCTION require_cash_expense_owner();
--> statement-breakpoint
CREATE FUNCTION prevent_audit_log_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs es append-only';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_log_mutation();
