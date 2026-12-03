# Portada editorial: diseño y plan por pasos

Rediseño **solo visual** de la portada pública (`/`), con el lenguaje de una referencia de diseño (otro proyecto del
autor, hecho en Astro + GSAP), traducido a React + Tailwind 4 + `motion`. No se copia nada: se toman las medidas,
la composición y los tiempos.

## Qué se mantiene (no negociable)
- **Código que no se toca:** `src/core`, `src/application`, `src/infrastructure`, `actions.ts`, `*-schema.ts`, `/api`,
  el flujo de `/reservar`, el panel y `site-settings`.
  - En `page.tsx` y `layout.tsx` solo se pasan datos que ya dan `getSiteSettings()`, `getCatalog` o
    `getAssistantWhatsApp()`.
- **Paleta intacta:** no se añade ningún color en `globals.css`. Donde la referencia usa negro o blanco se usan
  `dark-canvas`, `light-canvas` y los `on-*`; el acento es `gold` o `gold-on-light`.
- **Textos y estructura que leen las pruebas:**
  - los textos, los ids (`#servicios`, `#para-ellas`, `#nosotros`, `#productos`, `#como-reservar`, `#ubicacion` y
    `#horario`), los nombres accesibles y los textos de los encabezados;
  - el `<header>` sigue siendo hijo directo de `<body>` (`dispositivos.spec.ts:14` y `site.spec.ts:19`) y mide como
    mucho 81 px;
  - el h1 conserva "D'luiss" y "Barber Shop" como texto: las mayúsculas salen del CSS.
- **"Para ellas"** conserva sus fuentes (Cormorant + Great Vibes) y su paleta spa.
- **`/reservar` y `/panel`** solo heredan las fuentes nuevas.

## Decisiones tomadas
| Tema | Decisión |
|---|---|
| Entrada del hero | **CSS** (`@keyframes`), con los tiempos y las curvas de la referencia: arranca con el primer dibujo y no deja texto oculto sin JS. El resto del movimiento va con `motion`. |
| Botones principales (Reservar del hero, barra móvil, "¿Toca corte?") | **Dorado lleno** con caja de flecha. Los secundarios llevan borde fino y se rellenan al pasar el ratón. |
| Nosotros | **1 foto** (la de siempre), un marco dorado de línea fina desplazado detrás y parallax en la foto. **Sin firma**: un trazo inventado parecería la firma real de Luis. |
| Contadores | No hay cifras reales: no se ponen. |
| Testimonios | Se reestilizan, pero la lista está vacía y sigue oculta. |
| Productos | No tienen foto: rejilla 3×2 de fichas de texto (nombre y precio). |
| Pausa del video | Pasa abajo a la derecha: arriba chocaría con la cabecera transparente. |

## Piezas compartidas (contratos)
**`landing/arrow-button.tsx`** (servidor)
- `arrowBtn(tone: "gold" | "dark" | "light", size?: "md" | "sm"): string`. Base:
  `group inline-flex h-12 items-stretch border text-xs font-semibold uppercase tracking-[0.12em] transition-colors duration-300 active:scale-[0.98]`.
- Tonos:
  - `gold`: `border-gold bg-gold text-on-gold`; al pasar el ratón, `bg-transparent text-gold`.
  - `dark`: `border-on-dark-canvas/60 text-on-dark-canvas`; al pasar el ratón, `border-gold bg-gold text-on-gold`.
  - `light`: `border-on-light-canvas text-on-light-canvas`; al pasar el ratón, `bg-on-light-canvas text-light-canvas`.
- `<ArrowLabel>{texto}</ArrowLabel>`: el texto en `flex items-center px-6 sm:px-8` (`px-4` en `sm`) y una caja
  `flex w-12 items-center justify-center border-l border-current` con `ArrowUpRight` de 18 px, `aria-hidden` y
  `group-hover:rotate-45 group-focus-visible:rotate-45` (300 ms).
- Se usa dentro de `BookLink` o de `<a>`, así que no cambian los `href`, la lógica de `bookingCta` ni el nombre accesible.
- `arrowLink`: el enlace "Reservar ↗" de las tarjetas. Subrayado de 1 px que crece de 0 a 100 % en hover y focus
  (`bg-[length:0%_1px] hover:bg-[length:100%_1px]`), y flecha de 16 px que gira 45°.

**`landing/section-heading.tsx`** (servidor)
- `SectionHeading({ eyebrow?, title, tone: "dark" | "light", align?: "left" | "center", id? })`.
- Eyebrow `text-xs uppercase tracking-[0.2em]` (`text-dark-muted` o `text-light-muted`).
- h2 `mt-3 text-2xl leading-[1.1] sm:text-3xl lg:text-4xl`.

**Títulos de la portada:** regla en `@layer base`:
`:where(.landing) :is(h1,h2,h3):not(:where(#para-ellas *)) { font-family: var(--font-display); font-weight: 700; text-transform: uppercase; letter-spacing: -0.01em; line-height: 1.1 }`.
El `<main>` de `page.tsx` lleva `className="landing"`. No se tocan los tokens `--text-*`.

**Movimiento** (se amplía `landing/reveal.tsx`; todo con `m.*` y respetando "reducir movimiento"):
- `RevealGroup` + `RevealItem`:
  - de `opacity: 0` y `y: 40` a `opacity: 1` y `y: 0`;
  - 0,8 s, ease `[0.25, 1, 0.5, 1]`, `staggerChildren` 0,08;
  - una sola vez, al entrar al 88 % (`viewport={{ once: true, margin: "0px 0px -12% 0px" }}`).
- `Parallax({ factor })`:
  - `useScroll({ target, offset: ["start end", "end start"] })` y `useTransform` a `y` de 0 a `-12% × factor`;
  - `useSpring` con stiffness 100 y damping 30;
  - solo desde 1024 px y sin "reducir movimiento" (`useReducedMotion`).
- `Magnetic`:
  - solo con `(hover: hover) and (pointer: fine)` y sin "reducir movimiento";
  - `x` e `y` = `clamp(±10 px, distancia al centro × 0,25)`, con `useSpring`; vuelven a 0 al salir.
- Solo se animan `transform` y `opacity`.

**Entrada del hero en CSS** (`globals.css`, dentro de `@media (prefers-reduced-motion: no-preference)`):
- **Fondo:** `scale(1.1)` → 1 en 2,2 s, `cubic-bezier(0.33, 1, 0.68, 1)`. El póster no se anima con opacidad (LCP).
- **Líneas del h1:** `translateY(110%)` → 0 dentro de una máscara `overflow-hidden`, 1 s,
  `cubic-bezier(0.22, 1, 0.36, 1)`, con retraso de 0,3 s + 0,12 s por línea.
- **Eyebrow, subtítulo, botones y esquinas:** `translateY(20px)` y opacidad 0 → 0 y 1, 0,6 s,
  `cubic-bezier(0.25, 1, 0.5, 1)`, desde 0,42 s y 0,08 s más por elemento.
- **Enlaces de la cabecera (solo en `/`):** `translateY(-16px)` y opacidad 0 → 0 y 1, 0,5 s, 0,04 s más por enlace.
- `animation-fill-mode: both`.
- Si `npm run lighthouse` baja de 85 en rendimiento, se quita la animación del h1 y se deja el resto.

## Cabecera y portada
- **Cabecera** (`landing/site-header.tsx`, cliente; dibuja el mismo `<header>`):
  - en `/` es transparente sobre el hero y pasa a `bg-dark-canvas` con `border-dark-outline` cuando el hero sale de
    la vista (IntersectionObserver sobre `[data-hero]`, con transición de color de 300 ms);
  - en el resto de rutas queda como ahora;
  - alto fijo en `--header-h`, una variable de medida (no de color) en `globals.css`);
  - en `/`, a la derecha: "Reservar" (`arrowBtn("dark", "sm")`, desde `sm`), que lee `getAssistantWhatsApp()` en el
    mismo `Suspense` de `SectionLinks`;
  - el menú móvil `<details>` funciona igual.
- **Barra superior:** se queda arriba de la cabecera, en el flujo normal.
- **Hero** (`hero.tsx`):
  - **Tamaño:** a sangre, `min-h-[calc(100svh-var(--topbar-h))]` en escritorio; en el móvil además se resta la barra
    "Reservar cita". El hero sube detrás de la cabecera (`-mt-[var(--header-h)]`).
  - **Fondo:** la foto o el video con `object-cover` y un degradado `from-dark-canvas/55 via-dark-canvas/30 to-dark-canvas/70`.
  - **Contenido centrado:**
    - eyebrow;
    - h1 de `clamp(2rem, 10.5vw, 7.5rem)` y `leading-[0.95]`, cada línea en su máscara;
    - subtítulo `max-w-md text-sm sm:text-base`;
    - botón principal dorado (mismas ramas `assistantHref` y `/reservar`) y "Ver servicios" con tono `dark`.
  - **Esquinas inferiores (desde `sm`):** a la izquierda la dirección (o el WhatsApp de contacto), a la derecha las
    redes. Salen de `getSiteSettings()`.
  - **Pestaña SCROLL:** abajo al centro, de 144 × 72 px, con `rounded-t-full` y el color de la franja siguiente.
    Enlaza a `#servicios` con `aria-label="Bajar a los servicios"`.
  - **Móvil:** la misma composición a pantalla completa, con el video detrás del texto.
- **Franja de ventajas:** justo debajo del hero, reestilizada: mayúsculas, filetes finos y mucho aire.

## Secciones (mismo contenido y comportamiento)
- **Servicios** (`ServiceGallery`):
  - fondo `dark-canvas`;
  - tarjeta: foto (se conserva, sin esquinas redondeadas), título h3 en mayúsculas, descripción, precio en Syne y
    "Reservar ↗" con `arrowLink`;
  - rejilla de 1, 2 y 4 columnas (`gap-x-8 gap-y-14`) con `RevealGroup`;
  - mismos nombres accesibles ("Reservar este servicio…", `/Fade/`).
- **Nosotros:** composición asimétrica de 12 columnas: la foto a la izquierda con su marco dorado desplazado y `Parallax`, el texto en el centro.
- **Testimonios:** tarjeta oscura flotante (`bg-dark-canvas p-8`) con la cita grande.
- **Productos:** rejilla `grid-cols-2 lg:grid-cols-3` de fichas cuadradas (nombre y precio en Syne) con
  `RevealGroup`. La foto de la sección queda como una banda ancha bajo el encabezado.
- **Tono editorial** (mayúsculas, filetes finos, mucho aire, sin esquinas redondeadas) para `ShopFacts`, Cómo reservar,
  Por qué venir, Horario, el cierre "¿Toca corte?", el pie y la barra superior. Sus datos no cambian.

## Plan por pasos (un commit + push por paso)
Opus revisa cada paso; `Coder` implementa, prueba y hace el commit.

**Comprobación de cada paso:**
- `npm run lint` y las pruebas tocadas;
- en los pasos visuales, capturas a 390 y 1440 px en `localhost:3000`, con los datos locales, revisadas antes del
  commit. Si `localhost:3000` no está levantado, `Coder` lo arranca y lo apaga al terminar. Nunca se cierra un
  servidor que no arrancó él.

| # | Commit |
|---|---|
| 1 | `docs: diseño de la portada editorial` (este documento) |
| 2 | `feat(portada): tipografía Syne y Plus Jakarta Sans` (layout, regla `.landing` y `CLAUDE.md`) |
| 3 | `feat(portada): botón flecha y enlace con flecha` (`arrow-button.tsx`) |
| 4 | `refactor(portada): botones flecha en lugar de goldBtn, darkGhostBtn, lightGhostBtn y darkBtn` (borra las constantes que queden sin uso) |
| 5 | `feat(portada): encabezado de sección` (`SectionHeading` en todas las secciones menos Para ellas) |
| 6 | `style(portada): esquinas rectas en botones y tarjetas` |
| 7 | `feat(portada): cabecera transparente sobre el hero` (+ "Reservar" a la derecha) |
| 8 | `feat(portada): hero a pantalla completa` |
| 9 | `feat(portada): esquinas del hero y pestaña SCROLL` (+ prueba e2e: la pestaña se ve entera sobre la barra móvil) |
| 10 | `feat(portada): entrada animada del hero en CSS` |
| 11 | `feat(portada): aparición escalonada, parallax y botones magnéticos` (`reveal.tsx`) |
| 12 | `feat(portada): franja de ventajas y datos de la barbería` |
| 13 | `feat(portada): servicios en rejilla editorial` |
| 14 | `feat(portada): Nosotros asimétrico con parallax` |
| 15 | `feat(portada): productos en rejilla y testimonios en tarjeta` |
| 16 | `feat(portada): cómo reservar y por qué venir editoriales` |
| 17 | `feat(portada): horario, cierre, pie y barra superior editoriales` |
| 18 | `fix(portada): repaso a 390, 768, 1024 y 1440` (sin scroll horizontal, áreas táctiles de 44 px, foco visible y orden de encabezados; selectores e2e si la estructura lo exige, nunca lo que comprueban) |
| 19 | `docs(qa): batería tras la portada editorial` |

El paso 19 corre:
- `npm run check`;
- `npm run test:e2e` (con Docker encendido);
- `npm run test:devices`, con las capturas revisadas;
- `npm run lighthouse` (85 en rendimiento y 95 en lo demás);
- capturas del panel y de `/reservar` con Syne, para comprobar que siguen legibles.

**Riesgos**
- **Sin JavaScript,** la cabecera de `/` se queda transparente también sobre las secciones claras.
- **Altos de las barras:** si la barra superior o la barra móvil cambian de alto, hay que ajustar `--topbar-h` y la
  resta del hero. La prueba del paso 9 lo vigila.
- **Ancho de Syne:** es ancha y puede apretar los títulos del panel (calendario, fichas). Se revisa en el paso 19.
- **Producción:** el despliegue no forma parte de este plan. Se pregunta al terminar.
