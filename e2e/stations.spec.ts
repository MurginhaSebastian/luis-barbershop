import { expect, test } from "@playwright/test";
import { E2E_WHATSAPP, PANEL_PASSWORD, resetCatalog, withE2eDatabase } from "./database";
import { seedBotBooking } from "./helpers";

test.afterEach(() => resetCatalog());

test("la portada prellena el profesional activo y el QR de espejo se descarga", async ({ page }) => {
  await resetCatalog();
  // Franja de pruebas independiente de la hora real en Lima.
  await withE2eDatabase(async (db) => {
    await db.query("DELETE FROM business_hours");
    await db.query("INSERT INTO business_hours (weekday, open_minute, close_minute) SELECT d, 0, 1440 FROM generate_series(0, 6) AS d");
  });
  const bot = "http://localhost:3101";
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: bot });
  await page.goto(bot + "/?profesional=jessi");
  const hero = page.locator("[data-hero]").getByRole("link", { name: "Reservar por WhatsApp" });
  await expect(hero).toHaveAttribute("href",
    `https://wa.me/${E2E_WHATSAPP.displayNumber}?text=${encodeURIComponent("Hola, quiero reservar en Spa con Jessi")}`);
  await page.goto(bot + "/?barbero=keyler");
  await expect(hero).toHaveAttribute("href",
    `https://wa.me/${E2E_WHATSAPP.displayNumber}?text=${encodeURIComponent("Hola, quiero cortarme con Keyler")}`);
  await page.goto(bot + "/?barbero=inexistente");
  await expect(hero).toHaveAttribute("href",
    `https://wa.me/${E2E_WHATSAPP.displayNumber}?text=${encodeURIComponent("Hola, quiero reservar una cita")}`);

  await page.goto(bot + "/panel/entrar");
  await page.getByText("Acceso de Luis con contraseña maestra", { exact: true }).click();
  await page.getByLabel("Clave").fill(PANEL_PASSWORD);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  const stations = page.getByRole("region", { name: "Estaciones", exact: true });
  await expect(stations.getByRole("article")).toHaveCount(4);
  for (const name of ["Luis", "Keyler", "Miguel", "Jessi"]) {
    const label = `Silla de ${name === "Jessi" ? "Spa" : "barbería"} de ${name}`;
    const image = stations.getByRole("img", { name: label });
    await image.scrollIntoViewIfNeeded();
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    expect((await image.boundingBox())?.width).toBeGreaterThan(200);
  }
  await expect(page.getByRole("link", { name: "Mi silla", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Calendario", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  const keyler = stations.getByRole("article").filter({ has: page.getByRole("heading", { name: "Silla 2 • Keyler" }) });
  await expect(keyler.getByRole("button", { name: "+ Al paso", exact: true })).toBeEnabled();
  const otherChair = await page.request.post(bot + "/api/panel/stations", {
    headers: { origin: bot }, data: { action: "walk-in", staffId: "10000000-0000-4000-8000-000000000002", serviceId: "20000000-0000-4000-8000-000000000002" },
  });
  expect(otherChair.status()).toBe(200);
  const keylerCut = await withE2eDatabase(async (db) => (await db.query("SELECT id FROM appointments WHERE barber_id = $1 AND status = 'IN_PROGRESS'", ["10000000-0000-4000-8000-000000000002"])).rows[0].id);
  expect((await page.request.post(bot + "/api/panel/stations", { headers: { origin: bot }, data: { action: "void", staffId: "10000000-0000-4000-8000-000000000002", appointmentId: keylerCut } })).status()).toBe(200);
  await page.reload();

  const card = stations.getByRole("article").filter({ has: page.getByRole("heading", { name: "Silla 1 • Luis" }) });
  const chair = card.getByRole("img", { name: "Silla de barbería de Luis" });
  await expect(chair).toHaveClass(/opacity-95/);
  await card.getByRole("button", { name: "+ Al paso", exact: true }).click();
  const walk = page.getByRole("dialog", { name: "Cliente al paso" });
  await walk.getByText("Fade", { exact: true }).click();
  await walk.getByRole("button", { name: /Sentar en silla ahora/ }).click();
  await expect(card.getByText("Cliente al paso", { exact: true }).first()).toBeVisible();
  await expect(chair).toHaveClass(/opacity-100/);
  // Cerrar el horario desde Horarios no impide terminar un servicio ya iniciado.
  await page.goto(bot + "/panel/horario");
  const weekday = new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", weekday: "long" }).format(new Date());
  const scheduleDay = page.getByRole("form", { name: weekday, exact: false });
  await scheduleDay.getByRole("switch").uncheck();
  await page.getByRole("button", { name: "Guardar horario" }).click();
  await expect(scheduleDay.getByText("Guardado.")).toBeVisible();
  await page.goto(bot + "/panel");
  await expect(card.getByRole("button", { name: /Terminar corte/ })).toBeEnabled();
  await card.getByRole("button", { name: /Terminar corte/ }).click();
  await expect(page.getByText("Duración corta", { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: "+ Al paso", exact: true })).toBeDisabled();
  await expect(card.getByRole("status").filter({ hasText: /Fuera de horario|Cerrado hoy/ })).toBeVisible();
  const outside = await page.request.post(bot + "/api/panel/stations", {
    headers: { origin: bot }, data: { action: "walk-in", staffId: "10000000-0000-4000-8000-000000000001", serviceId: "20000000-0000-4000-8000-000000000002" },
  });
  expect([400, 403]).toContain(outside.status());
  expect(await outside.json()).toMatchObject({ code: "OUTSIDE_BUSINESS_HOURS" });
  const audit = await withE2eDatabase(async (db) => (await db.query(
    "SELECT source, status, short_duration_flag FROM appointments WHERE status = 'COMPLETED'",
  )).rows);
  expect(audit).toEqual([{ source: "WALK_IN", status: "COMPLETED", short_duration_flag: true }]);

  await page.route((url) => url.searchParams.get("url") === "/images/chairs/jessi.png", (route) => route.abort());
  await page.reload();
  const spaFallback = stations.getByRole("img", { name: "Silla de Spa de Jessi" });
  await stations.getByRole("article").filter({ has: page.getByRole("heading", { name: /Jessi/ }) }).scrollIntoViewIfNeeded();
  await expect(spaFallback).toHaveJSProperty("tagName", "svg");
  await expect(spaFallback).toBeVisible();

  await page.goto(bot + "/panel/equipo");
  const jessi = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Jessi", exact: true }) });
  await jessi.getByRole("button", { name: "Copiar enlace" }).click();
  await expect(jessi.getByText("Enlace copiado")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    `https://wa.me/${E2E_WHATSAPP.displayNumber}?text=${encodeURIComponent("Hola, quiero reservar en Spa con Jessi")}`);
  await jessi.getByRole("button", { name: "QR para espejo" }).click();
  const qr = page.getByRole("dialog", { name: "Reserva con Jessi" });
  await expect(qr.getByRole("img")).toBeVisible();
  const download = page.waitForEvent("download");
  await qr.getByRole("link", { name: "Descargar PNG" }).click();
  expect((await download).suggestedFilename()).toBe("reserva-whatsapp.png");
  await qr.getByRole("button", { name: "Cerrar" }).click();
});

test("el calendario personal solo contiene citas del profesional autenticado", async ({ page, browser, baseURL }) => {
  await resetCatalog();
  const own = await seedBotBooking({ barber: "Keyler", name: "Cliente propio" });
  await seedBotBooking({ barber: "Miguel", name: "Cliente ajeno", date: own.date });
  await withE2eDatabase((db) => db.query("DELETE FROM business_hours"));
  await page.goto("/panel/entrar");
  await page.getByText("Acceso de Luis con contraseña maestra", { exact: true }).click();
  await page.getByLabel("Clave").fill(PANEL_PASSWORD);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/panel$/);
  const response = await page.request.post("/api/panel/equipo", {
    headers: { origin: baseURL! },
    data: { type: "pin", id: "10000000-0000-4000-8000-000000000002", pin: "5049", method: "password", credential: PANEL_PASSWORD },
  });
  expect(response.status()).toBe(200);
  const context = await browser.newContext({ baseURL, viewport: page.viewportSize() ?? undefined });
  try {
    const staff = await context.newPage();
    await staff.goto("/panel/entrar");
    await staff.getByRole("button", { name: /Keyler.*Barbería/ }).click();
    for (const digit of "5049") await staff.getByRole("button", { name: digit, exact: true }).click();
    await staff.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(staff).toHaveURL(/\/panel\/mi-silla$/);
    const chair = staff.getByRole("img", { name: "Silla de barbería de Keyler" });
    await expect(chair).toBeVisible();
    await expect.poll(() => chair.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    expect(await staff.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await expect(staff.getByRole("button", { name: /Cliente al paso/ })).toBeDisabled();
    await expect(staff.getByRole("status").filter({ hasText: /Fuera de horario|Cerrado hoy/ })).toBeVisible();
    const outside = await staff.request.post("/api/panel/stations", {
      headers: { origin: baseURL! }, data: { action: "walk-in", staffId: "10000000-0000-4000-8000-000000000002", serviceId: "20000000-0000-4000-8000-000000000002" },
    });
    expect([400, 403]).toContain(outside.status());
    expect(await outside.json()).toMatchObject({ code: "OUTSIDE_BUSINESS_HOURS" });
    await staff.goto(`/panel/mi-silla?vista=dia&dia=${own.date}&profesional=10000000-0000-4000-8000-000000000004`);
    const calendar = staff.getByRole("region", { name: "Mi calendario" });
    await expect(calendar.getByRole("group", { name: /Cliente propio/ })).toBeVisible();
    await expect(calendar.getByRole("group", { name: /Cliente ajeno/ })).toHaveCount(0);
    await expect(staff.getByRole("link", { name: /Agendar|Nueva cita/ })).toHaveCount(0);
    await staff.getByRole("link", { name: "Semana", exact: true }).click();
    await expect(calendar.getByRole("group", { name: /Cliente propio/ })).toBeVisible();
    await expect(calendar.getByRole("group", { name: /Cliente ajeno/ })).toHaveCount(0);
  } finally { await context.close(); }
});
