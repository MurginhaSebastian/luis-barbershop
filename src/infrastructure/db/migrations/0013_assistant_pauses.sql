CREATE TABLE "assistant_pauses" (
	"phone" text PRIMARY KEY NOT NULL,
	"paused_until" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	CONSTRAINT "assistant_pauses_reason" CHECK ("assistant_pauses"."reason" IN ('luis', 'handoff'))
);
