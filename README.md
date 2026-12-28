# D'luiss Barber Shop

Web de una barbería en Trujillo: los clientes reservan su hora en línea y el barbero lleva la agenda automatizado con un bot de whatsapp, el catálogo y
la web desde un panel propio. Precios en soles, horario de Lima.

[Web en producción](https://dluissbarbershop.com) · [Informe del proyecto](docs/informe-del-proyecto.md) · [QA de las subfases 2.1 y 2.2](docs/qa-subfases-2-1-2-2.md)

## Qué hace

**Para el cliente**
- Portada con video, servicios de Barbería y Spa, tarjetas con fotos de productos, horario, mapa y estado de apertura.
- Las reservas de autoservicio se hacen con el bot oficial de WhatsApp, sin crear cuenta. `/reservar` dirige al bot.
  En Barbería, «corte de siempre», «mi corte», «un corte» o una elección aún pendiente reservan un turno de
  45 minutos bajo «Por definir». El bot pide únicamente el día, la hora y el nombre que falten, avisa que
  barba, diseño o combo toman más tiempo y omite la duración interna salvo consulta. En Spa exige el servicio.
  Los cortes fuera del catálogo conservan el flujo de consulta con el profesional y el precio se acuerda en el local.
  «Por definir» y «Por cotizar» se excluyen del catálogo público y de la lista de precios del bot.
- En la conversación se eligen servicios, profesional y hora. El asistente usa el número que identifica Meta y
  registra el nombre de la persona que se atenderá. La cita dura la suma de sus servicios.
- Con menos de 2 h de antelación la cita nace confirmada. Si reserva antes, la confirma por WhatsApp con un
  toque (mensaje con su código); 35 min antes se le pide confirmar con botones "Sí, voy" / "No podré ir".
- Si a los 15 min de la cita aún no confirmó, queda **en riesgo**: sigue siendo suya, pero otro cliente puede
  reservar esa hora (y al primero se le avisa). A su hora, si nadie confirmó, vence.
- Puede cancelar por WhatsApp ("Cancelar KRT482") con 35 min o más de antelación, o al responder que no podrá
  ir al aviso de -35 min.
- Botón de WhatsApp y enlaces a redes, si la barbería los configura.

**Para el equipo** (`/panel/entrar`, con PIN personal)
- Luis (OWNER) ve las cuatro estaciones, los turnos de hoy, alertas de duración y el calendario completo en móvil
  y escritorio. Opera su propia silla y monitorea las de Keyler y Miguel (Barbería) y Jessi (Spa).
- Cada profesional (STAFF) accede a «Mi silla», sus turnos y su calendario personal Día/Semana. Puede sentar
  un turno próximo, registrar una atención al paso y terminarla. El servidor aísla citas y operaciones por perfil.
- «Equipo y Accesos» reúne nombre, área, estación, estado, enlace y QR de WhatsApp y gestión manual del PIN
  (seis dígitos para OWNER, cuatro para STAFF), con autorización del dueño y revocación de sesiones anteriores.
- Horarios generales y propios, bloqueos por horas y pausas de nuevos cortes muestran un reloj de 12 horas con selector a. m./p. m. Los formularios conservan `HH:mm` en hora de Lima al guardar.
- «Al paso» respeta la jornada vigente de Horarios y los bloqueos generales o individuales. Se deshabilita fuera
  de horario e indica la próxima apertura. Las atenciones en silla se cierran manualmente o automáticamente al
  vencer su duración estimada, con el límite de las 21:00 en Lima y una prórroga de +15 minutos antes del cierre.
  Si el servicio sigue pendiente, la silla se libera y el panel permite asignarlo posteriormente.
- Cola de espera con capacidad por estación y área, ausencias y pausas operativas, reservas grupales y herramientas
  del asistente para el modo dueño. Los servicios definidos usan las duraciones configuradas en el catálogo.
- Las cuatro tarjetas muestran imágenes de las sillas personalizadas, brillo al estar en atención y controles
  grandes. Cada profesional comparte un enlace directo `wa.me` o descarga un QR PNG con su mensaje prellenado.
- La agenda completa ofrece Día, Semana y Mes, filtro por profesional activo, iniciales, huecos, estados y ficha.
  Los cierres históricos anómalos se recortan visualmente a la duración estimada y al cierre del día, con la marca
  «Sin cierre manual». La ficha también identifica los servicios pendientes de asignación.
- Luis puede agendar desde `/panel/reservar`. La reserva manual se guarda confirmada.
- Citas por confirmar de cualquier día, con hasta cuándo puede confirmar cada cliente; también puede
  confirmar o cancelar a mano (abre WhatsApp con el mensaje escrito).
- Aviso push en el celular o la PC cuando alguien reserva, confirma o cancela por WhatsApp, y cuando una cita
  queda en riesgo.
- Servicios, productos, barberos, horario y bloqueos (feriados, vacaciones). Nada con citas se borra:
  se oculta.
- La web: contacto, Libro de Reclamaciones, secciones visibles y fotos de portada, servicios y productos.
  Las fotos se comprimen y se les quita la información de ubicación.
- Chats de WhatsApp con atajos y pausa del asistente mientras Luis atiende.

**Sincronización del bot:** reconoce el profesional y su área desde el enlace o QR, consulta horarios y bloqueos
vigentes, ofrece alternativas de la misma área y requiere autorización expresa antes de sustituir al profesional.
Agendar, modificar o cancelar se gestiona dentro del chat, con titularidad del número verificado por Meta.

Las subfases 2.1 y 2.2 están publicadas desde el 19 de diciembre de 2026. Las migraciones `0018`–`0023`
incorporan perfiles, acceso por PIN, estaciones y reconciliación del equipo, preservando citas históricas.
La actualización operativa de diciembre incorpora las migraciones hasta `0032_turn_autoclose.sql`, que registra
el autocierre, las prórrogas y la asignación de servicios pendientes.

## Tecnología

Next.js 16 (App Router, Partial Prerender) · React 19 · TypeScript estricto · Tailwind CSS 4 · shadcn/ui ·
Zod 4 · PostgreSQL (17 en local, 18 en Railway) + Drizzle · Web Push (VAPID) · WhatsApp Cloud API · Anthropic,
OpenAI y Groq · Vitest · Playwright + axe ·
Lighthouse.

Organizada en **Clean Architecture**. Las dependencias solo apuntan hacia dentro y ESLint lo hace cumplir:

```
app (rutas, Server Actions)  ──►  presentation (UI)  ──►  application (casos de uso, puertos)  ──►  core (dominio)
                                  infrastructure (Postgres, push, fotos)  ──►  application
```

| Carpeta | Contenido |
|---|---|
| `src/core/` | Entidades, reglas y agenda (huecos libres, apertura). TypeScript puro, sin librerías. |
| `src/application/` | Casos de uso y puertos (interfaces de repositorios, avisos, fotos). |
| `src/infrastructure/` | Postgres/Drizzle, Web Push, WhatsApp, almacenamiento de fotos, sesión del panel. `container.ts` lo monta todo. |
| `src/presentation/` | Componentes (portada, reserva, panel) y utilidades de formato. |
| `src/app/` | Páginas, Server Actions y rutas (`/api/whatsapp`, `/api/cron/vencer`): validan con Zod y llaman al caso de uso. |
| `e2e/` | Pruebas de navegador. |
| `scripts/` | Clave del panel, claves VAPID, video de portada, Lighthouse, mutaciones y carga. |

## Puesta en marcha

Requisitos: Node 24, Docker Desktop.

```bash
npm install
cp .env.example .env
npm run db:up        # Postgres en Docker, puerto 5433
npm run db:migrate
npm run db:seed      # datos de ejemplo ficticios
npm run panel:clave  # clave del panel: copia las líneas PANEL_* a .env
npm run panel:push   # opcional, avisos push: copia las líneas VAPID_* a .env
npm run dev          # http://localhost:3000 (panel en /panel)
```

## Variables de entorno

| Variable | Para qué | Notas |
|---|---|---|
| `DATABASE_URL` | Postgres | Con Supabase solo cambia esta. |
| `PANEL_PASSWORD_HASH`, `PANEL_SESSION_SECRET` | Entrar al panel | `npm run panel:clave`. Sin ellas nadie entra. |
| `OWNER_INITIAL_PIN` | Configuración inicial de Luis | Opcional. PIN no trivial de 6 dígitos. Se aplica al arrancar después de migrar si Luis todavía no tiene PIN. |
| `VAPID_SUBJECT`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Avisos push | `npm run panel:push`. Cambiarlas obliga a reactivar cada dispositivo. |
| `SUPABASE_URL` | Fotos en Supabase Storage | Debe existir **también al compilar**: `next.config.ts` la usa para permitir sus imágenes. |
| `SUPABASE_SERVICE_ROLE_KEY` | Subir fotos | Solo servidor; nunca con prefijo `NEXT_PUBLIC_`. |
| `SUPABASE_BUCKET` | Bucket público de las fotos | |
| `IMAGE_STORAGE` | `local` guarda las fotos en disco | Sin Supabase, solo en un servidor con disco persistente. |
| `UPLOADS_DIR` | Carpeta de fotos en disco | En Railway, debe apuntar al volumen persistente. |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | Confirmación por WhatsApp | Ver [Configurar WhatsApp](#configurar-whatsapp). Sin ellas las citas se confirman a mano y nunca quedan en riesgo. |
| `WHATSAPP_DISPLAY_NUMBER` | Número al que escriben para confirmar | El conectado a la API, solo cifras con 51. Un chip aparte: **no** es el WhatsApp de Luis. |
| `AI_PROVIDER`, `AI_FALLBACK_PROVIDER`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY` | Asistente de IA en WhatsApp | Principal Anthropic por defecto, respaldo OpenAI si tiene clave, luego Groq y asistente básico. Modelos configurables con `ANTHROPIC_MODEL`, `OPENAI_MODEL`, `GROQ_MODEL` o `AI_MODEL`. En producción se verificaron Claude Haiku 5.5 y Groq. |
| `CRON_SECRET` | Ciclo de confirmaciones | La tarea `GET /api/cron/vencer` lo exige; se llama cada 5 minutos (aviso de -35 min, en riesgo a -15, vencida a su hora). |
| `SITE_URL` | Enlaces en los mensajes | La dirección pública, con `https://`. |

### Recuperar acceso al panel

En `/panel/entrar`, abre «Acceso de Luis con contraseña maestra». En «Equipo y Accesos», cambia el PIN del perfil bloqueado y confirma con la contraseña maestra. El panel muestra el nuevo PIN al guardar y revoca las sesiones anteriores de ese perfil. Si cambias el PIN de Luis, vuelve a entrar al cerrar el aviso.

Conserva `PANEL_SESSION_SECRET` al desplegar otra versión. Si lo rotas, asigna nuevos PINs con la contraseña maestra. El secreto se utiliza para firmar las sesiones y proteger los PINs junto con sus sales individuales.

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo. |
| `npm run check` | Lint (cero avisos), tipos, tests y build. Obligatorio antes de cada commit. |
| `npm test` | Pruebas unitarias y de integración (Vitest; la integración usa la base `barbershop_test`). |
| `npm run test:coverage` | Cobertura, con mínimos obligatorios. |
| `npm run test:mutation` | Rompe reglas críticas a propósito y exige que algún test lo detecte. |
| `npm run test:e2e` | Navegador (Edge) contra el build real, con axe, en móvil y escritorio. |
| `npm run test:ia -- -t "<caso>"` | Evalúa conversaciones contra Groq real. Consume cuota y se detiene ante un 429. |
| `npm run test:devices` | iPhone, iPad, Android, Safari, Firefox y Edge a 1920; deja capturas en `test-results/`. La primera vez: `npx playwright install webkit firefox`. |
| `npm run lighthouse -- <url>` | Lighthouse en móvil y escritorio sobre `npm run build && npm start`; informes en `.lighthouse/`. |
| `npm run media:video -- <video> --horizontal\|--vertical [--inicio s]` | Prepara el video de portada (necesita ffmpeg: `winget install Gyan.FFmpeg`). |
| `npm run db:generate` / `db:migrate` / `db:seed` | Migraciones y datos de ejemplo. |
| `npx tsx scripts/normalize-stale-turns.ts` | Simulación de normalización de turnos vencidos o con duración anómala. Requiere `--apply` para guardar cambios, después de un respaldo y la revisión de los candidatos. |

## Calidad

- **19 de diciembre de 2026:** 904 pruebas de Vitest aprobadas, además de lint, tipos y build.
- **26–27 de diciembre de 2026:** TypeScript sin errores, 223 pruebas de los tres archivos dirigidos de asistente,
  herramientas y catálogo aprobadas, y `npm run build` con código 0 en el merge `35904ce`.
- **Navegador:** 280 escenarios en móvil y escritorio, 276 aprobados y cuatro omitidos por diseño. Los cuatro
  selectores que fallaron inicialmente se corrigieron y pasaron en la repetición dirigida. Las cuatro pruebas de
  estaciones también pasaron tras integrar las ilustraciones y ampliar los controles.
- **Lighthouse local del 3 de diciembre:** portada móvil 85, 95 y 96 en rendimiento (mediana 95). Escritorio
  100 en las cuatro categorías. El panel excluye sus páginas de los buscadores.
- Resultados en [QA de las subfases 2.1 y 2.2](docs/qa-subfases-2-1-2-2.md) y [QA histórico](docs/qa-2026-11.md).

## Producción y pendientes

**Actualización del 26–27 de diciembre de 2026.** La rama `fix/por-definir-45-y-script` se integró en `main`
mediante `35904ce`. La migración `0032_turn_autoclose.sql` está aplicada en producción y se verificaron
`auto_closed`, `needs_service_assignment` y `extension_minutes`. `npm run db:migrate` y el build terminaron
con código 0; el merge se subió a `origin/main`.

Se generó un respaldo PostgreSQL 18 de 150.429 bytes, privado y excluido de Git. El script detectó un único
turno histórico anómalo, se aplicó la corrección de cierre y la segunda simulación devolvió cero pendientes.
Se conservaron los registros y los precios. La portada respondió HTTP 200 sin las etiquetas internas
«Por definir» ni «Por cotizar»; el respaldo permaneció intacto.

### Historial de publicación del 19 de diciembre

El [PR #3](https://github.com/MurginhaSebastian/luis-barbershop/pull/3) se integró en `main` con el commit
`4bd1df1` el 19 de diciembre de 2026. Railway ejecutó `npm run db:migrate` antes de arrancar y terminó en
SUCCESS (despliegue `abd0a673-b81f-4c68-be30-bc2ae5ca28f0`). Se restauró y ensayó previamente un respaldo
privado de PostgreSQL de 239.198 bytes. Las seis migraciones pendientes (`0018`–`0023`) se aplicaron,
se conservaron las 30 citas existentes y quedaron cuatro profesionales activos sin duplicados.

El smoke test confirmó HTTP 200 en portada, panel y cuatro imágenes, HTTP 401 en el endpoint OWNER sin sesión,
webhook firmado HTTP 200 y rechazo de peticiones sin firma. Tras desactivar Public Networking de PostgreSQL,
se verificaron el acceso al panel, la consulta del equipo, el número oficial con Meta, los modelos de Anthropic y
Groq y registros de mensajes entregados y leídos. Las comprobaciones se hicieron sin crear ni modificar citas.

Para preparar otro entorno, ejecuta `npm run db:migrate`, genera claves propias `PANEL_*` y `VAPID_*`, configura
HTTPS y define el almacenamiento de fotos. Con Supabase, `SUPABASE_URL` debe estar disponible al compilar y ejecutar.
Para WhatsApp, configura el webhook, `SITE_URL` y el cron de confirmaciones cada cinco minutos.

Quedan por validar en campo un flujo completo de reserva y cambio de cita con un número de prueba, el ciclo de
plantillas de Meta y los avisos push en teléfonos físicos.
Consulta el [estado y los pendientes](docs/informe-del-proyecto.md#8-producción-y-pendientes).

## Configurar WhatsApp

1. Consigue un chip **solo para confirmar citas**, distinto del WhatsApp de Luis: un número conectado a la API
   ya no se puede usar en la app de WhatsApp. En [developers.facebook.com](https://developers.facebook.com)
   crea una app de tipo **Business** y añade el producto **WhatsApp**. Para probar, Meta da un número de prueba.
2. En *WhatsApp > API Setup* copia el **Phone number ID** a `WHATSAPP_PHONE_NUMBER_ID`, y en *Configuración
   de la app > Básica* el **App secret** a `WHATSAPP_APP_SECRET`. Para producción, crea un usuario del
   sistema en Meta Business con un **token permanente** (`WHATSAPP_TOKEN`).
3. Inventa un `WHATSAPP_VERIFY_TOKEN` largo. En *WhatsApp > Configuration > Webhook* pon la URL
   `https://<tu-dominio>/api/whatsapp` y ese token, y suscríbete al campo **messages**. En local, expón el
   puerto con `ngrok http 3000` y usa su dirección.
4. Crea las dos plantillas de utilidad y comprueba su aprobación. El adaptador envía `recordatorio_cita` con
   idioma `es` y `cita_vencida` con `es_PE`, según las variantes registradas en el código.
   - **`recordatorio_cita`**: cuerpo "Hola {{1}}, tu cita de hoy a las {{2}} en D'luiss Barber Shop está por
     empezar. Si no la confirmas antes de las {{3}}, la hora quedará libre para otro cliente. ¿Vienes?" y dos
     botones de **respuesta rápida**, en este orden: "Sí, voy" y "No podré ir".
   - **`cita_vencida`** (a quien perdió su hora en riesgo): cuerpo "Hola {{1}}, te informamos que tu reserva del
     {{2}} fue liberada porque no se confirmó a tiempo. Si tienes alguna consulta sobre esta reserva, responde a
     este mensaje." Se envía sin botones.
5. Pon ese número en `WHATSAPP_DISPLAY_NUMBER` (solo cifras, con 51): es al que escriben los clientes para
   confirmar. El WhatsApp de Luis se queda en `/panel/web` para el botón flotante, y quien escriba al número
   automático con una consulta recibe ese número de Luis.
6. Programa `GET /api/cron/vencer` cada 5 minutos con la cabecera `Authorization: Bearer <CRON_SECRET>`
   mediante el programador del entorno.
7. Asistente con IA: configura `AI_PROVIDER` y las claves de los proveedores elegidos. El asistente responde
   en lenguaje natural usando hasta 16 mensajes de las últimas cuatro horas y el borrador de conversación
   persistente. El servidor valida las propuestas de cita; las confirmaciones no requieren otra llamada al modelo.

Consulta en Meta la tarifa vigente para las plantillas de utilidad en Perú.

## Créditos

Fotos de ejemplo de Unsplash ([`public/images/CREDITS.md`](public/images/CREDITS.md)) y videos de Mixkit
([`public/videos/CREDITS.md`](public/videos/CREDITS.md)), con licencias que permiten el uso comercial. Son
provisionales hasta tener los de la barbería.
