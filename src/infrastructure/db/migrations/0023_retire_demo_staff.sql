ALTER TABLE "barbers" ADD COLUMN "is_demo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Retira solo los perfiles ficticios existentes. Los IDs y todas las citas,
-- servicios históricos y bloqueos siguen asociados a su profesional original.
-- No se modifica ningún dueño ni slug canónico del equipo real.
UPDATE barbers
SET is_demo = true, active = false, token_version = token_version + 1, updated_at = now()
WHERE NOT is_owner AND NOT is_demo
  AND coalesce(slug, '') NOT IN ('luis', 'keyler', 'miguel', 'jessi')
  AND (
    regexp_replace(normalize(lower(btrim(name)), NFD) COLLATE "C", U&'[\0300-\036F]', '', 'g')
      IN ('carlos', 'juan', 'lucia', 'barbero invitado', 'estilista invitada')
    OR lower(btrim(slug)) IN ('carlos', 'juan', 'lucia', 'barbero-invitado', 'estilista-invitada')
  );--> statement-breakpoint
ALTER TABLE "barbers" ADD CONSTRAINT "barbers_demo_inactive" CHECK (not "barbers"."is_demo" or not "barbers"."active");
