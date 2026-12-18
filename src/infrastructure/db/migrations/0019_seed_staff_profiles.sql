-- Custom SQL migration file, put your code below! --
-- Reutiliza al dueño actual y los profesionales por nombre, conservando sus citas.
DO $$
DECLARE
  profile record;
  existing_id uuid;
BEGIN
  LOCK TABLE barbers IN SHARE ROW EXCLUSIVE MODE;
  FOR profile IN SELECT * FROM (VALUES
    ('luis', 'Luis', true, 'barberia'),
    ('keyler', 'Keyler', false, 'barberia'),
    ('miguel', 'Miguel', false, 'barberia'),
    ('jessi', 'Jessi', false, 'spa')
  ) AS initial(slug, name, owner, area) LOOP
    SELECT b.id INTO existing_id FROM barbers b
    WHERE (profile.owner OR NOT b.is_owner) AND (
      (profile.owner AND b.is_owner)
      OR b.slug = profile.slug
      OR regexp_replace(normalize(lower(btrim(b.name)), NFD) COLLATE "C", U&'[\0300-\036F]', '', 'g') = profile.slug
    )
    ORDER BY b.is_owner DESC, coalesce(b.slug = profile.slug, false) DESC, b.active DESC,
      EXISTS (SELECT 1 FROM appointments a WHERE a.barber_id = b.id) DESC, b.id LIMIT 1;

    IF existing_id IS NULL THEN
      INSERT INTO barbers (slug, name, is_owner, areas)
      VALUES (profile.slug, profile.name, profile.owner, ARRAY[profile.area])
      ON CONFLICT (slug) DO NOTHING;
    ELSE
      UPDATE barbers SET
        slug = CASE WHEN EXISTS (SELECT 1 FROM barbers other WHERE other.slug = profile.slug AND other.id <> existing_id)
          THEN barbers.slug ELSE profile.slug END,
        name = profile.name, is_owner = profile.owner,
        areas = array_prepend(profile.area, array_remove(areas, profile.area)), updated_at = now()
      WHERE id = existing_id AND (
        (slug IS DISTINCT FROM profile.slug AND NOT EXISTS (
          SELECT 1 FROM barbers other WHERE other.slug = profile.slug AND other.id <> existing_id
        ))
        OR name IS DISTINCT FROM profile.name OR is_owner IS DISTINCT FROM profile.owner
        OR areas[1] IS DISTINCT FROM profile.area
      );
    END IF;
  END LOOP;
END $$;
