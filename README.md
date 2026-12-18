# D'luiss Barber Shop

Web de una barbería en Trujillo: los clientes reservan su hora en línea y el barbero lleva la agenda automatizado con un bot de whatsapp, el catálogo y
la web desde un panel propio. Precios en soles, horario de Lima.

[Web en producción](https://dluissbarbershop.com) · [Informe del proyecto](docs/informe-del-proyecto.md) · [Registro de QA](docs/qa-2026-11.md)

## Qué hace

**Para el cliente**
- Portada con video, servicios de Barbería y Spa, tarjetas con fotos de productos, horario, mapa y estado de apertura.
- Las reservas de autoservicio se hacen con el bot oficial de WhatsApp, sin crear cuenta. `/reservar` dirige al bot.
  Si el cliente escribe sin elegir un servicio, el asistente le envía el enlace a la sección de servicios.
  Cuando el cliente pide un corte que no encuentra en la web, lo invita primero a pasar por el local con una foto.
  Si el cliente pide una cita, la agenda registra «Corte a consultar» y bloquea 70 minutos. WhatsApp confirma el
  día y la hora de forma breve. El precio se acuerda en el local.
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
- Luis ve las cuatro estaciones, la lista cronológica de hoy y las alertas de duración. «Equipo y Accesos» permite
  crear perfiles y administrar sus PINs.
- Cada profesional opera su silla desde «Mi silla». Puede sentar un turno próximo, registrar una atención al paso
  y marcarla como terminada. La silla bloquea disponibilidad durante la atención y se libera al terminar.
- El equipo puede compartir la portada personalizada o descargar un QR PNG que abre el bot con el mensaje
  prellenado para su estación.
- Agenda en vistas Día, Semana y Mes, con filtro por profesional, huecos libres, estados y ficha de cita.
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

La subfase 2.2 agrega la migración `0021_station_appointments.sql`. Al publicar esta versión, aplícala con
`npm run db:migrate`. La función usa la configuración existente del sitio y del número oficial de WhatsApp.

## Tecnología

Next.js 16 (App Router, Partial Prerender) · React 19 · TypeScript estricto · Tailwind CSS 4 · shadcn/ui ·
Zod 4 · PostgreSQL 17 + Drizzle · Web Push (VAPID) · WhatsApp Cloud API · Groq · Vitest · Playwright + axe ·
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
| `AI_PROVIDER`, `GROQ_API_KEY`, `AI_MODEL` | Asistente de IA en WhatsApp | Vacío: responde el asistente básico (código y palabras clave). `AI_PROVIDER=groq` con la clave de Groq: responde la IA, con el modelo `openai/gpt-oss-120b` salvo que `AI_MODEL` diga otro. |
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

## Calidad

- **4 de diciembre de 2026:** 793 pruebas de Vitest aprobadas, además de lint, tipos y build, en la revisión
  `34fa182`. Groq devolvió un 429 durante la segunda conversación de regresión.
- **Navegador:** la reserva manual quedó verificada de punta a punta en móvil y escritorio. La suite cubre
  también reserva pública, agenda, accesibilidad con axe y flujos de WhatsApp simulados.
- **Lighthouse local del 3 de diciembre:** portada móvil 85, 95 y 96 en rendimiento (mediana 95). Escritorio
  100 en las cuatro categorías. El panel excluye sus páginas de los buscadores.
- Resultados completos en [QA](docs/qa-2026-11.md) y [auditoría](docs/auditoria-2026-11.md).

## Producción y pendientes

Producción corre en Railway con PostgreSQL y un volumen persistente para las fotos. La migración `0014` quedó
aplicada. El 4 de diciembre se verificaron la portada, la reserva pública, el acceso al panel y el desafío del webhook y con miras a mejoras
Para preparar otro entorno, ejecuta `npm run db:migrate`, genera claves propias `PANEL_*` y `VAPID_*`, configura
HTTPS y define el almacenamiento de fotos. Con Supabase, `SUPABASE_URL` debe estar disponible al compilar y ejecutar.
Para WhatsApp, configura el webhook, `SITE_URL` y el cron de confirmaciones cada cinco minutos.

Quedan por verificar una conversación real por WhatsApp, el ciclo completo de plantillas de Meta, las
regresiones de Groq con cupo disponible, los avisos push en teléfonos físicos y la portada con contenido real.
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
7. (Opcional) Asistente con IA: crea una clave en [console.groq.com](https://console.groq.com) y pon
   `AI_PROVIDER=groq` y `GROQ_API_KEY`. Responderá en lenguaje natural, con las mismas reglas de la web. Los
   mensajes pasan por Groq y se usan hasta 2 horas como contexto. El asistente borra los mensajes que
   cumplen 24 horas la siguiente vez que atiende un mensaje.

Consulta en Meta la tarifa vigente para las plantillas de utilidad en Perú.

## Créditos

Fotos de ejemplo de Unsplash ([`public/images/CREDITS.md`](public/images/CREDITS.md)) y videos de Mixkit
([`public/videos/CREDITS.md`](public/videos/CREDITS.md)), con licencias que permiten el uso comercial. Son
provisionales hasta tener los de la barbería.
