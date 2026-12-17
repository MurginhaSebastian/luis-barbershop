# Evidencia de QA de las subfases 2.1 y 2.2

## 1. Alcance y revisión de Git

La auditoría parte de `7f9714b`, en `feat/fase-2-2-estaciones-whatsapp`. `git fetch origin` y `git pull --ff-only` confirmaron que la rama ya estaba al día. El árbol de archivos seguidos estaba limpio. `.agents/` y `.codex/` ya estaban sin seguir. `4899fdf` (subfase 2.1) es antecesor de la rama vía `fb8927e` (PR #2).

| Hash | Cambio |
| --- | --- |
| `7f9714b` | Validación y documentación de estaciones |
| `42dd4c9` | Bloqueo de WhatsApp, auditoría y PostgreSQL |
| `a7f7e9a` | Pruebas de QR, permisos y duración |
| `e7e8e92` | Cuatro estaciones y auditoría para el dueño |
| `5004abc` | Mi silla y turnos propios |
| `e099234` | Tarjeta táctil y modal |
| `a28eec6` | Enlaces y QR |
| `41e61d5` | Reservas públicas al bot |
| `ad4713f` | Operaciones por rol |
| `59234d7` | Proyección por estación |

Se verificó el destino de `DATABASE_URL` sin exponer credenciales. `.env` apunta a `localhost:5433`, base `barbershop`. `.env.local` estaba ausente. Las pruebas con escritura usaron PostgreSQL 17 desechable en `127.0.0.1:55432`, con bases aisladas para Vitest, navegador y actualización SQL. El navegador usó perfiles y un número de prueba. No se enviaron mensajes a clientes ni se ejecutaron migraciones de producción.

## 2. Compilación y pruebas de base

| Comando | Salida |
| --- | --- |
| `npm run lint` | 0, sin errores ni advertencias de ESLint |
| `npx tsc --noEmit` | 0, sin diagnósticos |
| `npm test` | 0, 64 archivos y 873 pruebas aprobadas, con PostgreSQL |
| `npm run build` | 0, Next.js 16.4.6 compiló y generó 24 páginas durante el build |

La ejecución de Playwright enfocada en perfiles, estaciones y una regresión representativa terminó con código 1. Pasaron cuatro casos de perfiles y estaciones en móvil y escritorio. Fallaron dos ejecuciones del caso que todavía espera el formulario público anterior. La evidencia del caso está en la sección 9.

## 3. Perfiles base y repetición del seed

**Punto 1, FAIL para inventarios existentes.** En PostgreSQL sin perfiles anteriores, el seed produjo exactamente Luis (OWNER, Barbería), Keyler y Miguel (STAFF, Barbería), y Jessi (STAFF, Spa). Las dos repeticiones preservaron los cuatro perfiles. El test del repositorio verifica asimismo que reutilizar un profesional legado conserva el identificador asociado con sus citas.

Se agregó a la base desechable un segundo perfil activo con nombre Keyler y slug `legacy-keyler`. La siguiente ejecución de `0019_seed_staff_profiles.sql` preservó ambos perfiles activos, con cinco en total. La [línea 14](../src/infrastructure/db/migrations/0019_seed_staff_profiles.sql#L14) salta las filas cuyo slug canónico ya existe, y la [línea 17](../src/infrastructure/db/migrations/0019_seed_staff_profiles.sql#L17) solo busca perfiles reutilizables con slug nulo. Las altas deliberadas de otros profesionales también están permitidas. Queda por decidir qué duplicados deben reconciliarse y cómo conservar vínculos con citas.
