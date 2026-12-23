CREATE TABLE "daily_turns" (
	"turn_date" date NOT NULL,
	"area" "staff_area" NOT NULL,
	"daily_turn_number" integer NOT NULL,
	CONSTRAINT "daily_turns_turn_date_area_daily_turn_number_pk" PRIMARY KEY("turn_date","area","daily_turn_number"),
	CONSTRAINT "daily_turn_positive_number" CHECK ("daily_turns"."daily_turn_number" > 0)
);
--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "turn_date" date;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "turn_area" "staff_area";--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "daily_turn_number" integer;--> statement-breakpoint
ALTER TABLE "waiting_queue" ADD COLUMN "turn_date" date;--> statement-breakpoint
ALTER TABLE "waiting_queue" ADD COLUMN "daily_turn_number" integer;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_daily_turn_fk" FOREIGN KEY ("turn_date","turn_area","daily_turn_number") REFERENCES "public"."daily_turns"("turn_date","area","daily_turn_number") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiting_queue" ADD CONSTRAINT "waiting_queue_daily_turn_fk" FOREIGN KEY ("turn_date","area","daily_turn_number") REFERENCES "public"."daily_turns"("turn_date","area","daily_turn_number") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "appointments_daily_turn_idx" ON "appointments" USING btree ("turn_date","turn_area","daily_turn_number");--> statement-breakpoint
CREATE UNIQUE INDEX "waiting_queue_daily_turn_idx" ON "waiting_queue" USING btree ("turn_date","area","daily_turn_number");--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_daily_turn_complete" CHECK (num_nonnulls("appointments"."turn_date", "appointments"."turn_area", "appointments"."daily_turn_number") in (0, 3));--> statement-breakpoint
ALTER TABLE "waiting_queue" ADD CONSTRAINT "waiting_queue_daily_turn_complete" CHECK (("waiting_queue"."turn_date" is null) = ("waiting_queue"."daily_turn_number" is null));
--> statement-breakpoint
-- Renumerar las filas operativas anteriores una sola vez, también las ya anuladas.
WITH historical_turns AS (
  SELECT q.id, 'queue' AS kind, q.area, (q.created_at AT TIME ZONE 'America/Lima')::date AS turn_date, q.created_at
  FROM waiting_queue q
  UNION ALL
  SELECT a.id, 'appointment', b.area, (a.created_at AT TIME ZONE 'America/Lima')::date, a.created_at
  FROM appointments a JOIN barbers b ON b.id = a.barber_id WHERE a.source = 'WALK_IN'
), numbered AS (
  SELECT *, row_number() OVER (PARTITION BY turn_date, area ORDER BY created_at, id, kind)::integer AS daily_turn_number
  FROM historical_turns
), reserved AS (
  INSERT INTO daily_turns (turn_date, area, daily_turn_number)
  SELECT turn_date, area, daily_turn_number FROM numbered
  RETURNING *
), queues AS (
  UPDATE waiting_queue q SET turn_date = n.turn_date, daily_turn_number = n.daily_turn_number,
    name = CASE WHEN q.name ~ '^En espera #[0-9]+$' THEN 'En espera #' || n.daily_turn_number ELSE q.name END
  FROM numbered n JOIN reserved r USING (turn_date, area, daily_turn_number)
  WHERE n.kind = 'queue' AND q.id = n.id
)
UPDATE appointments a SET turn_date = n.turn_date, turn_area = n.area, daily_turn_number = n.daily_turn_number,
  customer_name = CASE WHEN a.customer_name ~ '^En atención · Turno #[0-9]+$' THEN 'En atención · Turno #' || n.daily_turn_number ELSE a.customer_name END
FROM numbered n JOIN reserved r USING (turn_date, area, daily_turn_number)
WHERE n.kind = 'appointment' AND a.id = n.id;
