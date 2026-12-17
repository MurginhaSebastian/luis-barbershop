# Auditoría de las subfases 2.1 y 2.2

Base auditada `7f9714b`, rama `feat/fase-2-2-estaciones-whatsapp`. Se conservaron cambios de QA únicamente en Git local porque Playwright devolvió código 1. La base PostgreSQL desechable se eliminó al detener su contenedor. [Evidencia, comandos y diez commits de la base auditada](qa-subfases-2-1-2-2-evidencia.md)

## 1. Tabla resumen

| # | Estado | Evidencia |
| --- | --- | --- |
| 1 | FAIL | Cuatro perfiles exactos en una base limpia. Un Keyler activo con otro slug sobrevivió al seed y dejó cinco perfiles. [Seed](../src/infrastructure/db/migrations/0019_seed_staff_profiles.sql#L14) |
| 2 | FAIL | UI y dominio exigen seis dígitos para OWNER y cuatro para STAFF. Zod acepta de cuatro a seis antes de la validación por rol. [Login HTTP](../src/app/api/panel/pin/route.ts#L11) · [Reset](../src/app/panel/staff-schema.ts#L9) |
| 3 | PASS | PIN débiles rechazados. Solo se persiste el hash, derivado con scrypt y comparado en tiempo constante. |
| 4 | PASS | 429, límite por IP, bloqueos por perfil y reset reservado al dueño. |
| 5 | PASS | STAFF queda en su silla. Equipo y operaciones de otra silla tienen guard de servidor y no hay ruta financiera. |
| 6 | PASS | Cambiar el PIN incrementa `tokenVersion` y revoca la sesión anterior en el siguiente request. |
| 7 | PASS | Cuatro estaciones visibles para OWNER, verificadas en navegador. |
| 8 | PASS | Vista propia sin importes ni reserva futura. La sesión STAFF recibió 403 al invocar consulta de horas manual. |
| 9 | PASS | Alta al paso transaccional con validación de área, nombre predeterminado y precio de BD. |
| 10 | PASS | Sentar un turno conserva su ID e inicia la atención en una acción. |
| 11 | FAIL | El turno se bloquea y libera correctamente. Si falta disponibilidad, la herramienta consulta a otros profesionales de la misma área. [Respaldo](../src/application/use-cases/assistant/bot-tool-executor.ts#L398) |
| 12 | PASS | Duración corta marcada por debajo del 35 %. Solo OWNER recibe la alerta. STAFF no puede modificar una cita completada. |
| 13 | MANUAL | Landing, enlaces, retiro del formulario y PNG comprobados. Pendiente que el bot real reconozca al profesional al recibir el mensaje prellenado. |
| 14 | FAIL | Migración y landing pasaron localmente. El escenario de reserva web antiguo sigue fallando. [Regresión](../e2e/booking.spec.ts#L77) |

Lint, TypeScript, build y los 64 archivos de Vitest pasaron, con 873 pruebas aprobadas. Playwright registró cuatro aprobaciones de perfiles y estaciones y dos fallos del escenario legado. El mismo fallo se reprodujo sin el bot en escritorio.

## 2. Brechas antes del merge

1. Sustituir las aserciones del formulario retirado por pruebas del enlace oficial y del caso en que el asistente está desconectado. Revisar los demás escenarios que navegan por el flujo anterior.
2. Revisar los duplicados del catálogo preexistente antes de aplicar un cambio al seed. Conservar el historial de citas y las relaciones con el profesional.
3. Resolver si un nombre explícito puede generar alternativas de otros profesionales del área. La implementación actual las consulta cuando se agotan los huecos propios.
4. Validar la longitud del PIN con Zod después de resolver el rol, además de mantener la validación de dominio.

## 3. Checklist manual

Con el sitio local en modo de prueba, abrir [Keyler](http://localhost:3000/?barbero=keyler) y [Jessi](http://localhost:3000/?barbero=jessi). Desde el celular, escanear el QR descargado de [Mi silla](http://localhost:3000/panel/mi-silla). Enviar el mensaje prellenado a un número de pruebas y confirmar que la primera respuesta conserva el profesional y el área. Detener la prueba antes de confirmar una reserva.

## 4. Despliegue futuro

- Comparar el historial de migraciones de Railway con el de la rama y respaldar PostgreSQL. Si falta `0021_station_appointments.sql`, aplicar `npm run db:migrate` en la publicación. Desde una instalación previa a 2.1, aplicar también las migraciones pendientes 0018–0020 en el orden del journal. Verificar que la tarea de migración esté configurada en Railway.
- Mantener `SITE_URL`, `WHATSAPP_DISPLAY_NUMBER`, la configuración de WhatsApp Cloud y las claves del asistente y del panel existentes. La subfase 2.2 no requiere variables nuevas en producción. `OWNER_INITIAL_PIN` es opcional y se usa solo para inicializar a Luis cuando todavía no tiene PIN.
