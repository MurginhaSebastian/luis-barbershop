-- Equipo inicial real y catálogo de ejemplo para desarrollo (precios en céntimos de sol).
-- Se puede repetir sin duplicar ni sustituir los profesionales ya migrados.
INSERT INTO barbers (id, name, slug, is_owner, areas) VALUES
  ('10000000-0000-4000-8000-000000000001', 'Luis', 'luis', true, '{barberia}'),
  ('10000000-0000-4000-8000-000000000002', 'Keyler', 'keyler', false, '{barberia}'),
  ('10000000-0000-4000-8000-000000000003', 'Jessi', 'jessi', false, '{spa}'),
  ('10000000-0000-4000-8000-000000000004', 'Miguel', 'miguel', false, '{barberia}')
ON CONFLICT DO NOTHING;

INSERT INTO services (id, name, duration_minutes, price_cents, area) VALUES
  ('20000000-0000-4000-8000-000000000001', 'Corte clásico', 30, 3000, 'barberia'),
  ('20000000-0000-4000-8000-000000000002', 'Fade', 45, 3500, 'barberia'),
  ('20000000-0000-4000-8000-000000000003', 'Perfilado de barba', 30, 2000, 'barberia'),
  ('20000000-0000-4000-8000-000000000004', 'Cejas', 15, 1000, 'barberia'),
  ('20000000-0000-4000-8000-000000000005', 'Manicure de prueba', 60, 4000, 'spa')
ON CONFLICT DO NOTHING;

INSERT INTO products (id, name, price_cents) VALUES
  ('30000000-0000-4000-8000-000000000001', 'Cera mate', 3500),
  ('30000000-0000-4000-8000-000000000002', 'Aceite para barba', 4000),
  ('30000000-0000-4000-8000-000000000003', 'Shampoo para barba', 3000)
ON CONFLICT DO NOTHING;

-- Lunes (1) a sábado (6): 10:00–14:00 y 15:00–20:00.
INSERT INTO business_hours (weekday, open_minute, close_minute)
SELECT d, t.open_minute, t.close_minute
FROM generate_series(1, 6) AS d, (VALUES (600, 840), (900, 1200)) AS t(open_minute, close_minute)
ON CONFLICT DO NOTHING;
