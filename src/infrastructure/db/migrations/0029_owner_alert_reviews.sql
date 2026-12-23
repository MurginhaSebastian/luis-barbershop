CREATE TABLE "owner_alert_reviews" (
	"kind" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"event_at" timestamp with time zone NOT NULL,
	"reviewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by_staff_id" uuid NOT NULL,
	CONSTRAINT "owner_alert_reviews_kind_subject_id_event_at_pk" PRIMARY KEY("kind","subject_id","event_at"),
	CONSTRAINT "owner_alert_reviews_kind" CHECK ("owner_alert_reviews"."kind" in ('report', 'waiting-void', 'cut-void', 'short-cut'))
);
--> statement-breakpoint
ALTER TABLE "owner_alert_reviews" ADD CONSTRAINT "owner_alert_reviews_reviewed_by_staff_id_barbers_id_fk" FOREIGN KEY ("reviewed_by_staff_id") REFERENCES "public"."barbers"("id") ON DELETE no action ON UPDATE no action;