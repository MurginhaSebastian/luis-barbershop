# Validación local de los cambios acumulados

Usar PostgreSQL local. La rama acumulada de operaciones está integrada en `main`. Los datos de Playwright viven en `barbershop_e2e` y los escenarios de Vitest no requieren proveedores de IA reales.

## Preparación

```powershell
git log -18 --oneline
$env:DATABASE_URL='postgresql://barbershop:barbershop@127.0.0.1:5433/barbershop'
npm run db:up
npm run db:migrate
```

Para probar WhatsApp con números ficticios, levantar el receptor local en otra terminal.

```powershell
node -e "import('./e2e/fake-meta.ts').then(m => m.startFakeMeta())"
```

Configurar el proceso del proyecto con los siguientes valores de prueba y levantar `npm run dev`. Usar los mismos valores de firma en la terminal del cliente simulado.

```powershell
$env:DATABASE_URL='postgresql://barbershop:barbershop@127.0.0.1:5433/barbershop'
$env:WHATSAPP_API_URL='http://localhost:3199'
$env:WHATSAPP_TOKEN='local-test-token'
$env:WHATSAPP_PHONE_NUMBER_ID='LOCAL-PHONE'
$env:WHATSAPP_DISPLAY_NUMBER='51999900000'
$env:WHATSAPP_APP_SECRET='local-whatsapp-test-secret'
$env:WHATSAPP_VERIFY_TOKEN='local-test-verify'
$env:OWNER_WHATSAPP_PHONE='51999900001'
$env:BOT_AUTO_RESUME_HOURS='3'
$env:STT_PROVIDER='gemini'
$env:STT_API_KEY=''
npm run dev
```

Panel en [localhost:3000/panel](http://localhost:3000/panel). Abrir otra ventana con Keyler y usar el PIN configurado localmente. El chat simulado se inicia con `npm run chat:whatsapp -- 51911111111` desde una terminal con las mismas variables. Consultar las salidas en [localhost:3199/mensajes](http://localhost:3199/mensajes). Las conversaciones libres requieren configurar el proveedor del modelo. Para reproducir un fallo de persistencia o una transcripción, utilizar las pruebas con mocks y datos ficticios.

## Recorrido manual

- [ ] Confirmar 50 min para servicio básico y pendiente de barbería, duraciones reales para combinados y Spa. Crear un servicio largo y cambiarlo desde la espera.
- [ ] Crear un corte al paso, completar antes de tiempo y sentar al siguiente. Revisar que la Agenda muestre horas reales y bloques consecutivos sin encimarse. Revisar número diario y cierre efectivo.
- [ ] Probar espera individual, varios y cola general. Agregar hasta el cierre, comprobar el aviso y terminar las atenciones existentes. Probar eliminar con motivo y reasignar en la misma área.
- [ ] Alternar los permisos de Keyler en Equipo y Accesos y volver a cargar su sesión. Enviar reporte, revisar el aviso como Luis y comprobar el estado tras recargar.
- [ ] Ausente hoy, reactivación, permisos futuros, conflictos y pausa/reanudación de nuevos cortes. Verificar separación entre Barbería y Spa.
- [ ] En Estaciones de hoy → Pausar nuevos cortes → Franja horaria, elegir `02:00 p. m.` hasta `03:30 p. m.`. Comprobar que se guardan las 14:00–15:30 de Lima.
- [ ] En Horarios, editar el horario semanal general, propio y un bloqueo por horas con el selector a. m./p. m.; comprobar que 12:00 a. m. equivale a medianoche y 12:00 p. m. a mediodía.
- [ ] Reservar dos o tres personas en paralelo o seguidas, comprobar grupo, cancelación y cambio de hora.
- [ ] Cliente simulado: solicitar reserva y confirmar dos veces; preguntar por otro barbero antes y después de reservar; escribir «Pero ya quedé a las 2:30 hoy» en otro chat y abrir Chats para ver el aviso.
- [ ] Cliente simulado: «Mi hijo está durmiendo, luego te digo qué corte», «Buzz cut con taper fade», «Fade, pero quisiera ondulado», «Corte de barbería». Comprobar servicio, observaciones, precio, fecha legible y hora antes de confirmar. Probar «Ok», «Gracias», «Vale», «Listo».
- [ ] Probar coexistencia y reactivación, Modo Dueño por texto y audio con mocks. Comprobar citas sin teléfono y confirmación requerida. Con STT sin clave debe ofrecer texto; la transcripción real requiere un proveedor y audio configurados.
- [ ] Comprobar perfiles, PIN, permisos entre cuentas, QR, landing y catálogo existentes. Registrar pantalla, pasos y resultado de cualquier diferencia encontrada antes de repetir ajustes.

## Autocierre y normalización de turnos antiguos

La migración `0032_turn_autoclose.sql` añade los campos `auto_closed`, `needs_service_assignment` y `extension_minutes` con sus valores iniciales. Se reutiliza `completed_at` como hora de finalización; la reserva original y sus precios permanecen registrados. El cron existente `/api/cron/vencer` revisa los turnos abiertos en cada ejecución, y la lectura de Agenda, estaciones o disponibilidad vuelve a comprobarlos. El límite diario es 21:00 de Lima.

1. En local, ejecuta `npm run db:migrate` y revisa Estaciones o Agenda.
2. Antes de normalizar en producción, guarda un `pg_dump` y prueba la restauración. Puedes inventariar los turnos abiertos con la consulta de solo lectura `SELECT id, starts_at, started_at, ends_at FROM appointments WHERE status = 'IN_PROGRESS' ORDER BY starts_at;`.
3. Aplica la migración aditiva y deja que el cron autenticado existente realice el barrido; también puedes abrir Estaciones para ejecutarlo de forma inmediata. Un registro antiguo se cerrará con su hora estimada, quedará marcado como automático y, si carece de servicio, aparecerá en Servicios pendientes para asignarlo manualmente. No se necesita un `UPDATE` manual ni eliminar citas.
4. Revisa los registros sin servicio desde Estaciones de hoy o Mi silla y selecciona el servicio real.
