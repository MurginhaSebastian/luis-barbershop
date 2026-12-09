CREATE TABLE "conversation_state" (
	"phone" text PRIMARY KEY NOT NULL,
	"draft" jsonb,
	"draft_expires_at" timestamp with time zone,
	"pending_action" jsonb,
	"pending_action_expires_at" timestamp with time zone
);
