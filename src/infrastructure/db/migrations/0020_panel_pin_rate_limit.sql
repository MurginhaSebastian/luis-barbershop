CREATE TABLE "panel_pin_attempts" (
	"ip_key" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"attempts" integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX "panel_pin_attempts_expiry_idx" ON "panel_pin_attempts" USING btree ("expires_at");