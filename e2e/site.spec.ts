import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { resetBookings, withE2eDatabase } from "./database";
import { bookUntilData, chooseBarber, chooseDay, chooseServices } from "./helpers";

test.beforeEach(() => resetBookings());

async function expectNoSeriousA11yIssues(page: Page, where: string) {
  // La entrada animada del hero (opacidad) falsearía el contraste si axe mide a mitad de animación.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity));
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const serious = violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
  expect(serious, where).toEqual([]);
}

/** Que la cabecera fija no tape lo que se acaba de abrir. */
async function expectBelowHeader(page: Page, target: Locator) {
  await expect(target).toBeInViewport();
  const headerBottom = await page.locator("body > header").evaluate((h) => h.getBoundingClientRect().bottom);
  expect(await target.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(headerBottom);
}

async function expectNoHorizontalScroll(page: Page, where: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, where).toBeLessThanOrEqual(0);
}

test.describe("portada", () => {
  test("muestra todas sus secciones con datos reales de la base", async ({ page }) => {
    await page.goto("/");
    const h1 = page.getByRole("heading", { level: 1 });
    await expect(h1).toContainText("D'luiss");
    await expect(h1).toContainText("Barber Shop");
    for (const name of ["Servicios", "Para ellas", "Por qué venir", "Cómo reservar", "Para llevar a casa", "Horario"]) {
      await expect(page.getByRole("heading", { name, level: 2 })).toBeVisible();
    }
    await expect(page.getByRole("link", { name: /Reservar este servicio/ })).toHaveCount(4);
    await expect(page.getByText("Lunes a sábado")).toBeVisible();
    // Sin opiniones reales, la sección de testimonios no aparece.
    await expect(page.getByRole("heading", { name: "Lo que dicen" })).toHaveCount(0);
  });

  test("la pestaña SCROLL del hero se ve entera y nada la tapa", async ({ page }) => {
    await page.goto("/");
    const tab = page.getByRole("link", { name: "Bajar a los servicios" });
    await expect(tab).toBeInViewport({ ratio: 1 });
    // Centro y borde inferior: la barra fija del móvil taparía la parte de abajo.
    const covered = await tab.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [r.bottom - 2, r.top + r.height / 2].some((y) => !el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
    });
    expect(covered).toBe(false);
  });

  test("Para ellas muestra los servicios de spa, reserva uno y está en el menú", async ({ page }, info) => {
    await page.goto("/");
    const section = page.getByRole("region", { name: "Para ellas" });
    await expect(section).toContainText("Dluiss Spa & Beauty");
    await expect(section.getByRole("link", { name: /Corte clásico/ })).toHaveCount(0);
    const menu = info.project.name === "movil" ? page.getByRole("navigation", { name: "Secciones" }) : page.getByRole("navigation", { name: "Principal" });
    if (info.project.name === "movil") await page.locator("summary", { hasText: "Menú" }).click();
    await expect(menu.getByRole("link", { name: "Para ellas" })).toBeVisible();
    await section.getByRole("link", { name: /Manicure de prueba/ }).click();
    await expect(page).toHaveURL(/\/reservar\?servicios=/);
    await expect(page.getByLabel(/Manicure de prueba/)).toBeChecked();
  });

  test("cada enlace /#ancla de la cabecera y del menú móvil tiene su sección", async ({ page }, info) => {
    await page.goto("/");
    await page.getByRole("heading", { name: "Horario", level: 2 }).waitFor();
    if (info.project.name === "movil") await page.locator("summary", { hasText: "Menú" }).click();
    const hrefs = await page.locator('a[href^="/#"]').evaluateAll((as) => as.map((a) => a.getAttribute("href")!.slice(2)));
    expect(hrefs.length).toBeGreaterThan(0);
    for (const id of hrefs) await expect(page.locator(`[id="${id}"]`), `#${id}`).toHaveCount(1);
  });

  test("sin servicios de spa activos, Para ellas sale con su texto y WhatsApp, sin rejilla", async ({ page }) => {
    await withE2eDatabase(async (db) => {
      await db.query("UPDATE services SET active = false WHERE area = 'spa'");
      await db.query("INSERT INTO site_settings (id, data) VALUES (1, $1)", [{ contact: { whatsapp: "51900000000" } }]);
    });
    try {
      await page.goto("/");
      const section = page.getByRole("region", { name: "Para ellas" });
      await expect(section).toContainText("Dluiss Spa & Beauty");
      await expect(section).toContainText("Estamos preparando nuestra carta de servicios");
      await expect(section.getByRole("link", { name: "Consúltanos por WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/51900000000/);
      await expect(section.getByRole("link", { name: /Manicure de prueba/ })).toHaveCount(0);
      await expect(page.locator('a[href="/#para-ellas"]').first()).toHaveAttribute("href", "/#para-ellas");
      await expectNoSeriousA11yIssues(page, "Para ellas sin servicios");
    } finally {
      await withE2eDatabase(async (db) => {
        await db.query("UPDATE services SET active = true WHERE area = 'spa'");
        await db.query("DELETE FROM site_settings");
      });
    }
  });

  test("sin servicios de barbería activos, Servicios muestra un aviso y WhatsApp, sin tarjetas", async ({ page }) => {
    await withE2eDatabase(async (db) => {
      await db.query("UPDATE services SET active = false WHERE area = 'barberia'");
      await db.query("INSERT INTO site_settings (id, data) VALUES (1, $1)", [{ contact: { whatsapp: "51900000000" } }]);
    });
    try {
      await page.goto("/");
      const section = page.getByRole("region", { name: "Servicios" });
      await expect(section).toContainText("Estamos actualizando nuestra carta de servicios");
      await expect(section).not.toContainText("Toca un servicio");
      await expect(section.getByRole("link", { name: "Consúltanos por WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/51900000000/);
      await expect(page.getByRole("link", { name: /Reservar este servicio/ })).toHaveCount(0);
      await expectNoSeriousA11yIssues(page, "Servicios sin servicios");
    } finally {
      await withE2eDatabase(async (db) => {
        await db.query("UPDATE services SET active = true WHERE area = 'barberia'");
        await db.query("DELETE FROM site_settings");
      });
    }
  });

  test("el logo de la cabecera vuelve al inicio de la portada aunque ya estés en ella", async ({ page }) => {
    await page.goto("/#horario");
    await page.mouse.wheel(0, 20000);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(500);
    await page.getByRole("banner").getByRole("link", { name: /D.luiss Barber Shop/ }).click();
    await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(5);
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
  });

  test("el botón principal lleva a la reserva", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Reservar cita" }).first().click();
    await expect(page.getByRole("heading", { name: /Qué servicio/ })).toBeVisible();
  });

  test("el menú lleva a su sección, también desde la reserva", async ({ page }, info) => {
    test.skip(info.project.name === "movil", "En móvil el menú de anclas no se muestra.");
    await page.goto("/reservar");
    await page.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Horario" }).click();
    await expect(page).toHaveURL(/#horario$/);
    await expectBelowHeader(page, page.getByRole("heading", { name: "Horario", level: 2 }));
  });

  test("en el móvil, el menú lleva a su sección y se cierra", async ({ page }, info) => {
    test.skip(info.project.name !== "movil", "Desde md las secciones están en la cabecera.");
    await page.goto("/");
    const menu = page.locator("details", { has: page.locator("summary", { hasText: "Menú" }) });
    await menu.locator("summary").click();
    await page.getByRole("navigation", { name: "Secciones" }).getByRole("link", { name: "Horario" }).click();
    await expect(page).toHaveURL(/#horario$/);
    await expectBelowHeader(page, page.getByRole("heading", { name: "Horario", level: 2 }));
    await expect(menu).not.toHaveAttribute("open");

    // Con el teclado: Escape lo cierra y devuelve el foco al botón.
    await menu.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("navigation", { name: "Secciones" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).not.toHaveAttribute("open");
    await expect(menu.locator("summary")).toBeFocused();
  });

  test("en escritorio no hay menú desplegable", async ({ page }, info) => {
    test.skip(info.project.name === "movil", "Solo aplica desde md.");
    await page.goto("/");
    await page.getByRole("heading", { name: "Servicios" }).waitFor();
    await expect(page.locator("summary", { hasText: "Menú" })).toBeHidden();
  });

  test("la barra de datos dice si está abierto, dónde y desde cuánto", async ({ page }) => {
    await withE2eDatabase((db) =>
      db.query("INSERT INTO site_settings (id, data) VALUES (1, $1)", [
        { contact: { address: "Av. Prueba 123, Lima", mapsUrl: "https://maps.example.com/?q=prueba" } },
      ]),
    );
    try {
      await page.goto("/");
      const facts = page.getByRole("region", { name: "Datos de la barbería" });
      await expect(facts).toContainText(/Abierto ahora, hasta las \d\d:\d\d|Cerrado/);
      await expect(facts).toContainText("Av. Prueba 123, Lima");
      await expect(facts.getByRole("link", { name: "Cómo llegar" })).toHaveAttribute("href", "https://maps.example.com/?q=prueba");
      // El servicio más barato del ejemplo son las cejas.
      await expect(facts).toContainText("Desde S/ 10.00");
    } finally {
      await withE2eDatabase((db) => db.query("DELETE FROM site_settings"));
    }
  });

  test("con solo la dirección, Cómo llegar y Ver en el mapa buscan en Google Maps", async ({ page }) => {
    await withE2eDatabase((db) =>
      db.query("INSERT INTO site_settings (id, data) VALUES (1, $1)", [{ contact: { address: "Av. Prueba 123, Lima" } }]),
    );
    try {
      await page.goto("/");
      const search = "https://www.google.com/maps/search/?api=1&query=Av.%20Prueba%20123%2C%20Lima";
      const facts = page.getByRole("region", { name: "Datos de la barbería" });
      await expect(facts.getByRole("link", { name: "Cómo llegar" })).toHaveAttribute("href", search);
      await expect(page.locator("#como-reservar").getByRole("link", { name: /Ver en el mapa/ })).toHaveAttribute("href", search);
    } finally {
      await withE2eDatabase((db) => db.query("DELETE FROM site_settings"));
    }
  });

  test("un cierre de toda la barbería se anuncia como cerrado", async ({ page }) => {
    await withE2eDatabase((db) =>
      db.query("INSERT INTO schedule_blocks (barber_id, starts_at, ends_at, reason) VALUES (NULL, now() - interval '1 hour', now() + interval '3 days', 'Feriado')"),
    );
    await page.goto("/");
    const today = page.getByRole("region", { name: "Datos de la barbería" });
    await expect(today).toContainText("Cerrado");
    await expect(today).not.toContainText("Abierto");
  });

  test("todas las imágenes cargan", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("heading", { name: "Servicios" }).waitFor();
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 500) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 60));
      }
    });
    await page.waitForLoadState("networkidle");
    const broken = await page.locator("img").evaluateAll((imgs) =>
      imgs.filter((i) => !(i as HTMLImageElement).complete || (i as HTMLImageElement).naturalWidth === 0).map((i) => (i as HTMLImageElement).src),
    );
    expect(broken).toEqual([]);
  });

  test("a 320×640 no hay desborde horizontal ni fallos de accesibilidad", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/");
    await page.getByRole("heading", { name: "Servicios" }).waitFor();
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 300) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 80));
      }
      window.scrollTo(0, 0);
    });
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1000); // que terminen las entradas de Reveal (opacity 0 al inicio)
    await expectNoHorizontalScroll(page, "portada a 320");
    await expectNoSeriousA11yIssues(page, "portada a 320");
  });
});

test.describe("video de la portada", () => {
  test("arranca solo y sin sonido, es decorativo y se puede pausar", async ({ page }) => {
    await page.goto("/");
    const pause = page.getByRole("button", { name: "Pausar el video" });
    await expect(pause).toBeVisible();
    const video = page.locator("video");
    const state = await video.evaluate((v: HTMLVideoElement) => ({
      muted: v.muted,
      paused: v.paused,
      src: v.currentSrc,
      hidden: v.getAttribute("aria-hidden"),
      tab: v.tabIndex,
    }));
    expect(state).toMatchObject({ muted: true, paused: false, hidden: "true", tab: -1 });
    // Un solo video horizontal para todos los dispositivos.
    expect(state.src).toMatch(/portadas\.mp4$/);
    // Aparece sobre el póster solo cuando ya se mueve.
    await expect(video).toHaveCSS("opacity", "1");

    await pause.click();
    await expect(page.getByRole("button", { name: "Reproducir el video" })).toBeVisible();
    expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  });

  test("con ahorro de datos no descarga el video", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { saveData: true } }));
    const videos: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/videos/") && r.url().endsWith(".mp4")) videos.push(r.url());
    });
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Reproducir el video" })).toBeVisible();
    await page.waitForTimeout(1500);
    expect(videos).toEqual([]);
    // El póster sí está, para que la portada no quede vacía.
    expect(await page.locator("section").first().locator("img").evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  });
});

test("una dirección que no existe muestra la página 404 de la marca", async ({ page }) => {
  const response = await page.goto("/no-existe");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Esta página no existe" })).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Reservar cita" }).click();
  await expect(page.getByRole("heading", { name: /Qué servicio/ })).toBeVisible();
});

test("las cabeceras de seguridad están y no rompen nada", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));

  const response = await page.goto("/");
  const headers = response?.headers() ?? {};
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["x-powered-by"]).toBeUndefined();

  await page.getByRole("heading", { name: "Servicios" }).waitFor();
  await bookUntilData(page);
  await page.getByLabel("Nombre").fill("Cliente Prueba");
  await page.getByLabel(/Celular/).fill("900000456");
  await page.getByRole("button", { name: "Reservar cita" }).click();
  await page.getByRole("heading", { name: "Reserva registrada" }).waitFor();
  expect(problems).toEqual([]);
});

test("el panel se puede instalar y su service worker no queda en caché", async ({ request }) => {
  const sw = await request.get("/sw.js");
  expect(sw.headers()["content-type"]).toContain("javascript");
  expect(sw.headers()["cache-control"]).toContain("no-store");
  expect(sw.headers()["content-security-policy"]).toBe("default-src 'self'; script-src 'self'");

  expect(await (await request.get("/panel/entrar")).text()).toContain('rel="manifest" href="/panel.webmanifest"');
  const manifest = await (await request.get("/panel.webmanifest")).json();
  expect(manifest).toMatchObject({ start_url: "/panel", scope: "/panel", display: "standalone" });
  for (const icon of manifest.icons) expect((await request.get(icon.src)).ok()).toBe(true);
  // La web pública no se ofrece como app del panel.
  expect(await (await request.get("/")).text()).not.toContain('rel="manifest"');
});

test("el video se guarda en caché y se sirve por partes, como pide Safari", async ({ request }) => {
  for (const file of ["/videos/portadas.mp4"]) {
    const whole = await request.get(file);
    expect(whole.headers()["content-type"]).toBe("video/mp4");
    expect(whole.headers()["cache-control"]).toContain("max-age=604800");
    const part = await request.get(file, { headers: { Range: "bytes=0-99" } });
    expect(part.status()).toBe(206);
    expect((await part.body()).length).toBe(100);
  }
});

test.describe("adaptable", () => {
  for (const width of [375, 768, 1024, 1440]) {
    test(`sin scroll horizontal a ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      await page.getByRole("heading", { name: "Servicios" }).waitFor();
      await expectNoHorizontalScroll(page, "portada");

      await page.goto("/reservar");
      await page.getByRole("heading", { name: /Qué servicio/ }).waitFor();
      await expectNoHorizontalScroll(page, "paso 1");
      await chooseServices(page, [/Corte clásico/]);
      await expectNoHorizontalScroll(page, "paso 2");
      await chooseBarber(page, "Luis");
      await expectNoHorizontalScroll(page, "paso 3");
      await chooseDay(page);
      await page.getByRole("region", { name: "Mañana" }).getByRole("link").first().click();
      await page.getByRole("heading", { name: "Tus datos" }).waitFor();
      await expectNoHorizontalScroll(page, "paso 4");
    });
  }

  test("las zonas táctiles de la reserva miden al menos 44 px", async ({ page }, info) => {
    test.skip(info.project.name !== "movil", "Solo aplica al móvil.");
    await bookUntilData(page);
    const small = await page
      .getByRole("main")
      .locator("a, button, input:not([type=hidden])")
      .evaluateAll((els) =>
        els
          .filter((e) => e.getBoundingClientRect().height < 44)
          .map((e) => e.outerHTML.slice(0, 80)),
      );
    expect(small).toEqual([]);
  });
});

test.describe("privacidad", () => {
  test("la política carga, es accesible y se enlaza desde el pie y el paso de datos", async ({ page }) => {
    await page.goto("/privacidad");
    await expect(page.getByRole("heading", { level: 1, name: "Política de privacidad" })).toBeVisible();
    await expectNoSeriousA11yIssues(page, "privacidad");

    await page.goto("/");
    await page.getByRole("contentinfo").getByRole("link", { name: "Política de privacidad" }).click();
    await expect(page).toHaveURL(/\/privacidad$/);

    await bookUntilData(page);
    await expect(page.getByRole("main").getByRole("link", { name: "política de privacidad" })).toHaveAttribute("href", "/privacidad");
  });
});

test.describe("accesibilidad", () => {
  test("axe sin fallos graves en la portada y en cada paso", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("heading", { name: "Servicios" }).waitFor();
    await expectNoSeriousA11yIssues(page, "portada");

    await page.goto("/reservar");
    await page.getByRole("heading", { name: /Qué servicio/ }).waitFor();
    await expectNoSeriousA11yIssues(page, "paso 1");

    await chooseServices(page, [/Corte clásico/]);
    await expectNoSeriousA11yIssues(page, "paso 2");

    await chooseBarber(page, "Luis");
    await expectNoSeriousA11yIssues(page, "paso 3");

    await chooseDay(page);
    await page.getByRole("region", { name: "Mañana" }).getByRole("link").first().click();
    await page.getByRole("heading", { name: "Tus datos" }).waitFor();
    await expectNoSeriousA11yIssues(page, "paso 4");

    await page.getByLabel("Nombre").fill("Cliente Prueba");
    await page.getByLabel(/Celular/).fill("900000123");
    await page.getByRole("button", { name: "Reservar cita" }).click();
    await page.getByRole("heading", { name: "Reserva registrada" }).waitFor();
    await expectNoSeriousA11yIssues(page, "confirmación");
  });

  test("al cambiar de paso, el foco va al título", async ({ page }) => {
    await chooseServices(page, [/Corte clásico/]);
    await expect(page.getByRole("heading", { name: "¿Con quién?" })).toBeFocused();
    await chooseBarber(page, "Luis");
    await expect(page.getByRole("heading", { name: /Qué día/ })).toBeFocused();
  });

  test("se puede reservar solo con el teclado", async ({ page }) => {
    await page.goto("/reservar");
    // El paso llega en streaming y está oculto un instante: focus() no espera a que se vea.
    const service = page.getByLabel(/Corte clásico/);
    await service.waitFor();
    await service.focus();
    await page.keyboard.press("Space");
    // Sin JavaScript aún, "Continuar" sigue desactivado: un usuario real espera a que se active.
    await expect(page.getByRole("button", { name: "Continuar" })).toBeEnabled();
    await page.getByRole("button", { name: "Continuar" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "¿Con quién?" })).toBeFocused();

    await page.getByRole("main").getByRole("link", { name: "Luis" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: /Qué día/ })).toBeFocused();

    await chooseDay(page); // un día futuro: hoy, de noche, ya no tiene horas
    await page.getByRole("region", { name: "Tarde" }).getByRole("link").first().focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Tus datos" })).toBeFocused();

    await page.keyboard.press("Tab"); // Nombre, tras el título
    await expect(page.getByLabel("Nombre")).toBeFocused();
  });

  test("con movimiento reducido el video de la portada no arranca solo", async ({ browser }, testInfo) => {
    const context = await browser.newContext({ reducedMotion: "reduce", baseURL: testInfo.project.use.baseURL });
    const page = await context.newPage();
    await page.goto("/");
    const play = page.getByRole("button", { name: "Reproducir el video" });
    await expect(play).toBeVisible();
    await page.waitForTimeout(1000);
    expect(await page.locator("video").evaluate((v: HTMLVideoElement) => v.paused && v.readyState === 0)).toBe(true);
    // Quien quiera verlo, lo pide.
    await play.click();
    await expect(page.getByRole("button", { name: "Pausar el video" })).toBeVisible();
    await context.close();
  });
});
