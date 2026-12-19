import { expect, test } from "@playwright/test";
import { E2E_WHATSAPP, PANEL_PASSWORD, resetCatalog, withE2eDatabase } from "./database";
import { seedBotBooking } from "./helpers";

test("la portada prellena el profesional activo y el QR de espejo se descarga", async ({ page }) => {
  await resetCatalog();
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
  await expect(page.getByRole("link", { name: "Mi silla", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Calendario", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  const keyler = stations.getByRole("article").filter({ has: page.getByRole("heading", { name: "Silla 2 • Keyler" }) });
  await expect(keyler.getByRole("button", { name: "+ Al paso", exact: true })).toHaveCount(0);
  const forbidden = await page.request.post(bot + "/api/panel/stations", {
    headers: { origin: bot }, data: { action: "walk-in", staffId: "10000000-0000-4000-8000-000000000002", serviceId: "20000000-0000-4000-8000-000000000002" },
  });
  expect(forbidden.status()).toBe(403);

  const card = stations.getByRole("article").filter({ has: page.getByRole("heading", { name: "Silla 1 • Luis" }) });
  await card.getByRole("button", { name: "+ Al paso", exact: true }).click();
  const walk = page.getByRole("dialog", { name: "Cliente al paso" });
  await walk.getByText("Fade", { exact: true }).click();
  await walk.getByRole("button", { name: /Sentar en silla ahora/ }).click();
  await expect(card.getByText("Cliente al paso", { exact: true }).first()).toBeVisible();
  await card.getByRole("button", { name: /Terminar corte/ }).click();
  await expect(page.getByText("Duración corta", { exact: true })).toBeVisible();
  const audit = await withE2eDatabase(async (db) => (await db.query(
    "SELECT source, status, short_duration_flag FROM appointments",
  )).rows);
  expect(audit).toEqual([{ source: "WALK_IN", status: "COMPLETED", short_duration_flag: true }]);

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
  const context = await browser.newContext({ baseURL });
  try {
    const staff = await context.newPage();
    await staff.goto("/panel/entrar");
    await staff.getByRole("button", { name: /Keyler.*Barbería/ }).click();
    for (const digit of "5049") await staff.getByRole("button", { name: digit, exact: true }).click();
    await staff.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(staff).toHaveURL(/\/panel\/mi-silla$/);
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
