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

## 4. PIN y protección contra intentos

**Punto 2, FAIL en Zod.** La interfaz usa [`pinLength`](../src/presentation/components/panel/pin-login.tsx#L18), y dominio [`isValidPin`](../src/core/entities/staff-access.ts#L22) rechaza un PIN distinto de seis dígitos para OWNER y cuatro para STAFF. Sin embargo, el [esquema HTTP de login](../src/app/api/panel/pin/route.ts#L11) y el [esquema de reset](../src/app/panel/staff-schema.ts#L9) aceptan cualquier longitud de cuatro a seis, incluso cinco. La longitud exacta se valida después de resolver el perfil. El servidor sigue rechazando ese PIN. La discrepancia es la etapa de validación solicitada.

**Punto 3, PASS.** Las pruebas rechazan repeticiones y secuencias ascendentes o descendentes. [`staff-pin.ts`](../src/infrastructure/auth/staff-pin.ts#L6) aplica HMAC antes del hash derivado con [`scrypt`](../src/infrastructure/auth/password.ts#L7). La comparación usa [`timingSafeEqual`](../src/infrastructure/auth/password.ts#L22). El dato persistido es `pinHash`.

**Punto 4, PASS.** La ruta prueba 429 y `Retry-After`. En PostgreSQL diez intentos concurrentes entran por IP y los siguientes se limitan. STAFF se bloquea 2 min al tercer fallo, 15 min al quinto y de forma permanente al octavo. OWNER se bloquea 5 min al tercero y de forma permanente al quinto. El reset verifica el rol y limpia el contador.

## 5. Autorización y revocación

**Punto 5, PASS.** [`requireOwner`](../src/app/panel/session.ts#L31) redirige STAFF a `/panel/mi-silla` desde la vista panorámica y Equipo. El [endpoint de Equipo](../src/app/api/panel/equipo/route.ts#L21) devuelve 403 antes de procesar cambios del perfil, incluido el PIN propio. [La ruta de estaciones](../src/app/api/panel/stations/route.ts#L20) devuelve 403 por otra silla. No aparece ruta de ingresos/finanzas en el árbol ni campos monetarios en la proyección STAFF.

**Punto 6, PASS.** El [reset](../src/infrastructure/db/repositories/staff-repository.ts#L69) incrementa `tokenVersion` bajo transacción. La [sesión](../src/infrastructure/auth/session.ts#L38) compara esa versión y el rol contra el perfil actual. El test de PostgreSQL valida revocación y el [navegador](../e2e/staff.spec.ts#L60) confirma que la sesión previa vuelve a la pantalla de entrada en el siguiente request.

## 6. Panel y Mi silla

**Punto 7, PASS.** `/panel` exige OWNER y presenta las cuatro tarjetas con cuadrícula de dos columnas en pantalla amplia. En dos tamaños de navegador se verificó el conteo y la estación de Keyler. [Vista del dueño](../src/app/panel/page.tsx#L71) · [Prueba](../e2e/stations.spec.ts#L20)

**Punto 8, PASS.** `/panel/mi-silla` toma la identidad de la sesión. La [proyección](../src/application/use-cases/agenda/get-station-day.ts#L21) usa el profesional propio, entrega los nombres/duraciones de servicios y un contador de atenciones completadas. La [acción de consulta de horas de reserva manual](../e2e/staff.spec.ts#L48) devolvió 403 cuando se reprodujo con la sesión STAFF. La acción de crear aplica el mismo guard antes de validar o persistir.

## 7. Operaciones y auditoría

**Punto 9, PASS.** El selector filtra servicios activos por área y PostgreSQL comprueba de nuevo el área del servicio. El precio y la duración salen de BD y se copian en la línea del servicio. La ruta rechaza `priceSnapshot` recibido por el cliente. Dos altas simultáneas a la misma silla originaron una cita `IN_PROGRESS`, canal `WALK_IN`, cliente «Cliente al paso», minuto inicial redondeado y usuario de creación. [Transacción](../src/infrastructure/db/repositories/station-repository.ts#L75) · [Prueba](../src/infrastructure/db/repositories/repositories.test.ts#L660)

**Punto 10, PASS.** La prueba de PostgreSQL comprueba que `seat` cambia a `IN_PROGRESS` el mismo identificador y mantiene el inicio real. El cron respeta la atención en curso y otro profesional queda fuera. El turno se puede sentar desde 15 minutos antes. [Prueba](../src/infrastructure/db/repositories/repositories.test.ts#L690)

**Punto 12, PASS.** La frontera del 35 % se comprueba justo por debajo y en igualdad. Finalizar guarda actor y hora. Repetir el comando da conflicto. El [servidor](../src/application/use-cases/agenda/get-station-day.ts#L30) proyecta la alerta solo para OWNER y el navegador la vio después de terminar. STAFF carece de ruta de borrado o edición de una cita completada. Los comandos de silla solo aceptan transiciones vigentes.

## 8. Disponibilidad, enlace y QR

**Punto 11, FAIL para exclusividad.** En PostgreSQL, `consultar_huecos_dinamicos` con barbero explícito ofreció las 10:00, las quitó al sentar al cliente y las volvió a ofrecer al terminar. La consulta primaria carga la agenda de ese profesional. Si la agenda está llena, [`bot-tool-executor.ts`](../src/application/use-cases/assistant/bot-tool-executor.ts#L398) llama a [`alternatives`](../src/application/use-cases/booking/get-available-slots.ts#L38), que consulta a otros profesionales de la misma área. El [test existente](../src/application/use-cases/assistant/bot-tool-executor.test.ts#L259) exige esa respuesta alternativa. Son opciones separadas y no se mezclan áreas. Si se exige consultar exclusivamente al profesional pedido, ese respaldo incumple el requisito.

**Punto 13, MANUAL para el primer turno real.** `barbero` y `profesional` resuelven perfiles activos con la misma [función](../src/app/page.tsx#L84). Tests de navegador verificaron el mensaje Spa y el retorno al mensaje general para un slug inexistente. La prueba de enlaces verifica el mensaje de Keyler y WhatsApp oficial configurado. El [QR](../src/presentation/lib/station-qr.ts#L3) se genera localmente en PNG y se descargó en navegador. [`/reservar`](../src/app/reservar/page.tsx#L15) funciona como entrada al bot. El primer turno con proveedor y número reales queda para validar el reconocimiento de Keyler o Jessi por el modelo.

## 9. Regresión y actualización de base

**Punto 14, FAIL por regresión de pruebas.** [`e2e/booking.spec.ts:75`](../e2e/booking.spec.ts#L75) espera «Continuar» en el formulario público retirado. Con bot simulado, móvil agotó el tiempo de navegación y escritorio encontró el enlace de WhatsApp, pero ningún botón «Continuar». La repetición en escritorio con IA deshabilitada y sin redirección externa también falló en la [línea 77](../e2e/booking.spec.ts#L77). Se trata de un escenario obsoleto que debe cubrir el contrato actual de la reserva pública. Hay otros escenarios que invocan el mismo formulario y quedan para revisar. La landing personalizada pasó en ambos tamaños.

La actualización de datos **pasó localmente**. Se aplicaron las migraciones hasta 0020 a una base vacía, se insertó una cita confirmada con su línea de servicio y se aplicó 0021 dentro de una transacción. Se conservaron ID de cita, profesional, cliente, horarios, estado, duración y precio. La cita recibió canal `LEGACY`, campos de auditoría nulos y alerta falsa. Un intento de solape con `IN_PROGRESS` recibió el código PostgreSQL `23P01`. El arranque E2E también migró desde cero. La [0021](../src/infrastructure/db/migrations/0021_station_appointments.sql) está incluida en la rama auditada y queda pendiente de verificar contra el historial de migraciones de Railway antes de publicar.
