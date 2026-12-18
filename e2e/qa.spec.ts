import { expect, type Page, test } from "@playwright/test";
import { formatDayParts } from "../src/presentation/lib/format";
import { resetBookings, withE2eDatabase } from "./database";

const todayTitle = () =>
  new Date().toLocaleDateString("es-PE", { timeZone: "America/Lima", day: "numeric", month: "long", year: "numeric" });
import { bookUntilData, chooseBarber, chooseDay, chooseFirstHour, chooseServices, fillData, loginOwner, pendingCards, pendingList, seedBotBooking } from "./helpers";

test.beforeEach(() => resetBookings());

const BASE = "http://localhost:3100";

const login = loginOwner;
const submit = (page: Page) => page.getByRole("button", { name: "Guardar cita confirmada" });
const confirmed = (page: Page) => page.getByText("Cita confirmada", { exact: true });
const professionals = (page: Page) => page.getByRole("group", { name: "Elegir profesional" });
const availableHours = (page: Page) => page.getByRole("button", { name: /^\d{2}:\d{2}$/ });

async function bookAs(name: string) {
  await seedBotBooking({ name });
}

const count = (table: string) =>
  withE2eDatabase(async (db) => (await db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n as number);

const sql = (query: string) => withE2eDatabase((db) => db.query(query));

test.describe("datos hostiles", () => {
  test("un nombre con código no se ejecuta en el panel", async ({ page }) => {
    const attack = `<img src=x onerror="window.__xss=1">`;
    await bookAs(attack);
    await login(page);
    await expect(pendingCards(page).first()).toContainText(attack);
    expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
    await expect(pendingList(page).locator("img")).toHaveCount(0);
  });

  test("un nombre con comillas e intento de SQL se guarda como texto", async () => {
    const attack = `Robert'); DROP TABLE customers;--`;
    await bookAs(attack);
    expect(await count("customers")).toBe(1);
    const { rows } = await sql("SELECT customer_name FROM appointments");
    expect(rows[0].customer_name).toBe(attack);
  });

  test("un nombre larguísimo sin espacios no rompe el panel en el móvil", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await bookAs("A".repeat(60));
    await login(page);
    await expect(pendingCards(page).first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const card = await pendingCards(page).first().boundingBox();
    expect((card?.x ?? 0) + (card?.width ?? 0)).toBeLessThanOrEqual(375);
  });

  test("una petición falsificada desde otro sitio no crea la cita", async ({ page, request }) => {
    await bookUntilData(page);
    await fillData(page);
    // Se captura el envío real y se repite como si viniera de otra web.
    let forgedStatus = 0;
    await page.route("**/reservar**", async (route) => {
      const real = route.request();
      if (real.method() !== "POST") return route.continue();
      const forged = await request.fetch(real, { headers: { ...real.headers(), origin: "https://atacante.example" } });
      forgedStatus = forged.status();
      await route.abort();
    });
    await submit(page).click();
    await expect.poll(() => forgedStatus, { message: "el envío falsificado debe haberse hecho" }).toBeGreaterThanOrEqual(400);
    expect(await count("appointments")).toBe(0);
  });
});

test.describe("uso real y torpe", () => {
  test("en un celular lento, el catálogo y la elección de servicio funcionan al cargar JavaScript", async ({ page }) => {
    await login(page);
    let release = () => {};
    const javascript = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/_next/static/chunks/**/*.js", async (route) => {
      await javascript;
      await route.continue();
    });

    await page.goto("/panel/reservar", { waitUntil: "commit" });
    release();
    const service = page.getByRole("button", { name: /Corte clásico/ });
    await expect(service).toBeVisible();
    // Confirma que la selección sí responde una vez recuperada la conexión.
    await expect(async () => {
      if (await service.getAttribute("aria-pressed") === "true") {
        await service.click();
        await expect(service).toHaveAttribute("aria-pressed", "false", { timeout: 1000 });
      }
      await service.click();
      await expect(service).toHaveAttribute("aria-pressed", "true", { timeout: 1000 });
    }).toPass();
    const cejas = page.getByRole("button", { name: /^Cejas / });
    if (await cejas.getAttribute("aria-pressed") === "true") await cejas.click();
    await expect(page.getByText("Total: S/ 30.00")).toBeVisible();
  });

  test("el doble clic en Reservar crea una sola cita", async ({ page }) => {
    await bookUntilData(page);
    await fillData(page);
    await submit(page).dblclick();
    await expect(confirmed(page)).toBeVisible();
    expect(await count("appointments")).toBe(1);
  });

  test("recargar una reserva manual conserva el día enlazado y no crea citas", async ({ page }) => {
    await login(page);
    const day = new Date(Date.now() + 3 * 86_400_000);
    while (day.getUTCDay() === 0) day.setUTCDate(day.getUTCDate() + 1);
    const date = day.toISOString().slice(0, 10);
    await page.goto(`/panel/reservar?dia=${date}`);
    const selected = page.getByRole("list", { name: "Elegir día" }).getByRole("button", { pressed: true });
    const { weekday, day: dayOfMonth, month } = formatDayParts(date);
    const name = new RegExp(`^${weekday} ${dayOfMonth} ${month}$`, "i");
    await expect(selected).toHaveAccessibleName(name);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Día y hora disponible" })).toBeVisible();
    await expect(selected).toHaveAccessibleName(name);
    expect(await count("appointments")).toBe(0);
  });

  test("volver atrás tras reservar no duplica la cita", async ({ page }) => {
    await bookUntilData(page);
    await fillData(page);
    await submit(page).click();
    await expect(confirmed(page)).toBeVisible();
    await page.getByRole("link", { name: "Ver en la agenda" }).click();
    await page.goBack();
    await expect(page).toHaveURL(/\/panel\/reservar/);
    expect(await count("appointments")).toBe(1);
  });

  test("desde otra zona horaria e idioma, las horas siguen siendo las de Lima", async ({ browser }) => {
    const context = await browser.newContext({ timezoneId: "Asia/Tokyo", locale: "en-US", baseURL: BASE });
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(String(e)));

    const shown = await bookUntilData(page);
    await fillData(page);
    await submit(page).click();
    await expect(confirmed(page)).toBeVisible();
    await expect(page.getByText(shown, { exact: true })).toBeVisible();

    const { rows } = await sql("SELECT to_char(starts_at AT TIME ZONE 'America/Lima', 'HH24:MI') AS hora FROM appointments");
    expect(rows[0].hora).toBe(shown);
    expect(problems).toEqual([]);
    await context.close();
  });

  test("dos pestañas del panel: la segunda ve un aviso, no un error", async ({ page, context }) => {
    await bookAs("Cliente Prueba");
    await login(page);
    const other = await context.newPage();
    await other.goto("/panel?vista=dia");

    await page.getByRole("button", { name: "Confirmar cita" }).click();
    await expect(page.getByText("Nada por confirmar.")).toBeVisible();

    await other.getByRole("button", { name: "Confirmar cita" }).click();
    await expect(other.getByRole("main").getByRole("alert")).toContainText("ya no admite");
    await other.close();
  });

  test("una fecha imposible en el panel muestra hoy", async ({ page }) => {
    await login(page);
    await page.goto("/panel?dia=2026-02-30");
    await expect(page.getByRole("heading", { name: todayTitle() })).toBeVisible();
  });
});

test.describe("catálogo en situaciones raras", () => {
  test.afterEach(() =>
    withE2eDatabase(async (db) => {
      await db.query("UPDATE services SET active = true");
      await db.query("UPDATE barbers SET active = true");
      await db.query("UPDATE products SET active = true");
      await db.query("DELETE FROM business_hours");
      await db.query(`INSERT INTO business_hours (weekday, open_minute, close_minute)
        SELECT d, t.o, t.c FROM generate_series(1, 6) AS d, (VALUES (600, 840), (900, 1200)) AS t(o, c)`);
    }),
  );

  test("lo oculto no se ofrece en la web ni en la reserva", async ({ page }) => {
    await sql("UPDATE services SET active = false WHERE name = 'Fade'");
    await sql("UPDATE barbers SET active = false WHERE name = 'Barbero invitado'");
    await sql("UPDATE products SET active = false WHERE name = 'Cera mate'");

    await page.goto("/");
    await page.getByRole("heading", { name: "Servicios" }).waitFor();
    await expect(page.getByRole("link", { name: /Fade/ })).toHaveCount(0);
    await expect(page.getByText("Cera mate")).toHaveCount(0);

    await login(page);
    await chooseServices(page, [/Corte clásico/]);
    await expect(page.getByRole("button", { name: /Fade/ })).toHaveCount(0);
    await expect(professionals(page).getByRole("button", { name: "Barbero invitado" })).toHaveCount(0);
    await chooseBarber(page, "Luis");
    await chooseDay(page);
    await chooseFirstHour(page);
    await expect(submit(page)).toBeEnabled();
  });

  test("sin servicios la web lo dice y no se puede continuar", async ({ page }) => {
    await sql("UPDATE services SET active = false");
    await page.goto("/");
    await expect(page.getByText("Estamos actualizando nuestra carta de servicios.")).toBeVisible();
    await login(page);
    await page.goto("/panel/reservar");
    await expect(page.getByRole("heading", { name: "Aún no hay servicios visibles" })).toBeVisible();
    await expect(submit(page)).toHaveCount(0);
  });

  test("sin horario configurado la reserva lo explica en vez de romperse", async ({ page }) => {
    await sql("DELETE FROM business_hours");
    await login(page);
    await chooseServices(page, [/Corte clásico/]);
    await chooseBarber(page, "Luis");
    await expect(page.getByText("Ese día la barbería está cerrada.")).toBeVisible();
    await expect(submit(page)).toBeDisabled();
  });

  test("un barbero de vacaciones no ofrece horas, pero el otro sí", async ({ page }) => {
    await sql(`INSERT INTO schedule_blocks (barber_id, starts_at, ends_at)
      SELECT id, now() - interval '1 day', now() + interval '30 days' FROM barbers WHERE name = 'Luis'`);
    await login(page);
    await chooseServices(page, [/Corte clásico/]);
    await chooseBarber(page, "Luis");
    await expect(page.getByText(/No quedan horas libres ese día con Luis/)).toBeVisible();

    await chooseBarber(page, "Barbero invitado");
    await chooseDay(page);
    await expect(availableHours(page).first()).toBeVisible();
  });
});

test.describe("calidad general", () => {
  test("sin scroll horizontal a 320 px, el mínimo de accesibilidad", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    for (const path of ["/", "/reservar", "/panel/entrar", "/no-existe"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, path).toBeLessThanOrEqual(0);
    }
  });

  test("ningún enlace interno está roto", async ({ page, request }) => {
    const visited = new Set<string>();
    for (const start of ["/", "/reservar", "/panel/entrar"]) {
      await page.goto(start);
      await page.waitForLoadState("networkidle");
      const hrefs = await page.locator("a[href^='/']").evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
      for (const href of hrefs) visited.add(href.split("#")[0] || "/");
    }
    expect(visited.size).toBeGreaterThan(3);
    for (const href of visited) {
      expect((await request.get(href)).status(), href).toBeLessThan(400);
    }
  });

  test("cada página tiene idioma, título propio y un solo h1", async ({ page }) => {
    const titles = new Set<string>();
    for (const path of ["/", "/reservar", "/panel/entrar"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await expect(page.locator("html")).toHaveAttribute("lang", "es");
      await expect(page.locator("h1"), path).toHaveCount(1);
      titles.add(await page.title());
    }
    expect(titles.size).toBe(3);
  });

  test("los enlaces externos no dan acceso a la página original", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("heading", { name: "Servicios" }).waitFor();
    const unsafe = await page
      .locator("a[target=_blank]")
      .evaluateAll((links) => links.filter((a) => !a.getAttribute("rel")?.includes("noopener")).map((a) => a.outerHTML.slice(0, 80)));
    expect(unsafe).toEqual([]);
  });
});
