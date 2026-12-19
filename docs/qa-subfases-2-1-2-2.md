# Auditoría de las subfases 2.1 y 2.2

Base auditada `7f9714b`, rama `feat/fase-2-2-estaciones-whatsapp`. [Evidencia original de QA](qa-subfases-2-1-2-2-evidencia.md). Los hallazgos se corrigieron en commits separados y se validan en PostgreSQL desechable.

## 1. Tabla resumen

| # | Estado | Evidencia |
| --- | --- | --- |
| 1 | PASS | El seed detecta slug y nombre normalizado, y una cita del perfil heredado conserva su ID. La nueva migración 0022 reconcilia duplicados sin uso. |
| 2 | PASS | Zod exige seis dígitos para OWNER y cuatro para STAFF después de resolver el rol real. La verificación de dominio y los límites de intentos siguen activos. |
| 3 | PASS | PIN débiles rechazados. Solo se persiste el hash, derivado con scrypt y comparado en tiempo constante. |
| 4 | PASS | 429, límite por IP, bloqueos por perfil y reset reservado al dueño. |
| 5 | PASS | STAFF queda en su silla. Equipo y operaciones de otra silla tienen guard de servidor y no hay ruta financiera. |
| 6 | PASS | Cambiar el PIN incrementa `tokenVersion` y revoca la sesión anterior en el siguiente request. |
| 7 | PASS | Cuatro estaciones visibles para OWNER, verificadas en navegador. |
| 8 | PASS | Vista propia sin importes ni reserva futura. La sesión STAFF recibió 403 al invocar consulta de horas manual. |
| 9 | PASS | Alta al paso transaccional con validación de área, nombre predeterminado y precio de BD. |
| 10 | PASS | Sentar un turno conserva su ID e inicia la atención en una acción. |
| 11 | PASS | Los huecos propios excluyen la atención activa. Las alternativas se separan por otro profesional de la misma área y exigen autorización expresa antes de sustituirlo. |
| 12 | PASS | Duración corta marcada por debajo del 35 %. Solo OWNER recibe la alerta. STAFF no puede modificar una cita completada. |
| 13 | PASS (automatizado) | El mensaje de QR de Keyler o Jessi reconoce al profesional y su área en el primer turno sin pedir de nuevo su nombre. La entrega por Meta real se verifica cuando se publique. |
| 14 | PASS | La migración conserva IDs y citas; las pruebas E2E cubren el canal oficial y el aviso de desconexión. Todos los casos aplicables pasaron en la ejecución general o en la repetición de fallos. |

La revalidación de Vitest pasó con 882 pruebas y PostgreSQL aislado. Compilación, tipos y lint también pasaron. Playwright ejecutó 278 casos: 264 pasaron inicialmente, los 10 restantes pasaron después de ajustar sus selectores y 4 se omitieron por diseño del dispositivo. La tercera corrida completa se detuvo a petición del usuario para evitar repetir verificaciones. El contenedor PostgreSQL de QA se eliminó.

## 2. Cierre de hallazgos

1. Las pruebas de la entrada pública ahora cubren los enlaces de WhatsApp y el aviso de desconexión. Las que verifican la agenda o la edición de catálogo usan el flujo manual o el caso de uso de reserva como fixture.
2. La reconciliación preserva las identidades con citas o PIN. Si dos perfiles duplicados tienen vínculos históricos, su reunificación necesita revisión individual.
3. Las alternativas de la misma área quedan permitidas y el cambio de profesional requiere elección explícita.
4. Se aplicaron esquemas de PIN exactos según el rol del perfil recuperado del servidor.

## 3. Checklist manual

Con el sitio local en modo de prueba, abrir [Keyler](http://localhost:3000/?barbero=keyler) y [Jessi](http://localhost:3000/?barbero=jessi). Desde el celular, escanear el QR descargado de [Mi silla](http://localhost:3000/panel/mi-silla). Enviar el mensaje prellenado a un número de pruebas y confirmar que la primera respuesta conserva el profesional y el área. Detener la prueba antes de confirmar una reserva.

## 4. Despliegue futuro

- Comparar el historial de migraciones de Railway con el de la rama y respaldar PostgreSQL. Aplicar las pendientes mediante `npm run db:migrate`, incluida la reconciliación `0022_reconcile_staff_profiles.sql`. Desde una instalación previa a 2.1, se incluyen también las migraciones 0018–0021 pendientes en el orden del journal.
- Mantener `SITE_URL`, `WHATSAPP_DISPLAY_NUMBER`, la configuración de WhatsApp Cloud y las claves del asistente y del panel existentes. La subfase 2.2 no requiere variables nuevas en producción. `OWNER_INITIAL_PIN` es opcional y se usa solo para inicializar a Luis cuando todavía no tiene PIN.

## 5. Horarios de estaciones y sincronización de WhatsApp

- `+ Al paso` usa la jornada semanal vigente de Lima y los bloqueos generales o individuales del profesional. La apertura es inclusiva y el cierre exclusivo. El horario se valida en la transacción y un corte iniciado puede finalizar fuera de la jornada.
- OWNER y STAFF reciben el estado de horario desde el servidor. La tarjeta bloquea el inicio fuera de horario, muestra la próxima apertura y la edición de Horarios revalida las vistas del panel.
- El bot conserva el profesional y el área identificados en mensajes de enlaces directos y QR. La disponibilidad consulta el equipo activo y distingue las alternativas de la misma área.
- Los turnos en atención bloquean la agenda; al finalizar, se recalcula la disponibilidad. Los recordatorios y el flujo de reserva continúan en WhatsApp.
- La sección Horarios mantiene una jornada semanal común con excepciones por profesional mediante bloqueos. No requiere migraciones nuevas para estos ajustes.
- La validación de regresión utiliza un PostgreSQL desechable en localhost y los proyectos móvil y escritorio de Playwright.

**Resultado:** lint y TypeScript sin errores; Vitest 904/904 en 66 archivos, incluyendo PostgreSQL; compilación de producción correcta durante Playwright. De 280 escenarios E2E, 272 aprobaron inicialmente y los cuatro que fallaron por localizar el aviso también dentro del modal cerrado aprobaron al ajustar el selector y repetir únicamente esos casos. Los cuatro restantes se omiten por diseño del dispositivo: 276 aplicables aprobados, cero fallos pendientes.
