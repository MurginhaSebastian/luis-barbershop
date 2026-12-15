-- Custom SQL migration file, put your code below! --
-- Reutiliza al dueño actual y los profesionales por nombre, conservando sus citas.
DO $$
DECLARE
  profile record;
  existing_id uuid;
BEGIN
  FOR profile IN SELECT * FROM (VALUES
    ('luis', 'Luis', true, 'barberia'),
    ('keyler', 'Keyler', false, 'barberia'),
    ('miguel', 'Miguel', false, 'barberia'),
    ('jessi', 'Jessi', false, 'spa')
  ) AS initial(slug, name, owner, area) LOOP
    IF EXISTS (SELECT 1 FROM barbers WHERE slug = profile.slug) THEN CONTINUE; END IF;

    SELECT b.id INTO existing_id FROM barbers b
    WHERE b.slug IS NULL AND (
      (profile.owner AND b.is_owner) OR (NOT b.is_owner AND lower(btrim(b.name)) = profile.slug)
    )
    ORDER BY b.is_owner DESC, b.active DESC, b.id LIMIT 1;

    IF existing_id IS NULL THEN
      INSERT INTO barbers (slug, name, is_owner, areas)
      VALUES (profile.slug, profile.name, profile.owner, ARRAY[profile.area]);
    ELSE
      UPDATE barbers SET slug = profile.slug, name = profile.name, is_owner = profile.owner,
        areas = array_prepend(profile.area, array_remove(areas, profile.area)), updated_at = now()
      WHERE id = existing_id;
    END IF;
  END LOOP;
END $$;
