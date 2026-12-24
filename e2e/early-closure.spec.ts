import { expect, test } from "@playwright/test";
import { PANEL_PASSWORD, resetCatalog, withE2eDatabase } from "./database";
import { shopDateOf } from "../src/core/scheduling/availability";
import { seedBotBooking } from "./helpers";

test.afterEach(() => resetCatalog());

test("Luis puede cerrar con citas pendientes, terminar la atención y reabrir; el personal no puede cambiar el cierre", async ({ page, browser, baseURL }) => {
  await resetCatalog();
  await withE2eDatabase(async (db) => {
    await db.query("DELETE FROM business_hours");
    await db.query("INSERT INTO business_hours (weekday, open_minute, close_minute) SELECT d, 0, 1440 FROM generate_series(0, 6) AS d");
  });
  await seedBotBooking({ barber: "Miguel", name: "Cliente pendiente de hoy", date: shopDateOf(new Date()) });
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
  const chair = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Silla 1 • Luis" }) });
  await chair.getByRole("button", { name: "+ Al paso", exact: true }).click();
  const walk = page.getByRole("dialog", { name: "Cliente al paso" });
  await walk.getByText("Fade", { exact: true }).click();
  await walk.getByRole("button", { name: /Sentar en silla ahora/ }).click();
  await expect(page.getByRole("button", { name: /Terminar corte/ })).toBeEnabled();
  await page.getByRole("button", { name: "Cerrar local por hoy" }).click();
  const close = page.getByRole("dialog", { name: "Cerrar local por hoy" });
  await expect(close.getByText(/Hay 1 cita pendiente hoy/)).toBeVisible();
  await close.getByRole("button", { name: "Confirmar cierre" }).click();
  await expect(page.getByText("Local cerrado por hoy", { exact: true })).toBeVisible();

  const context = await browser.newContext({ baseURL });
  try {
    const staff = await context.newPage();
    await staff.goto("/panel/entrar");
    await staff.getByRole("button", { name: /Keyler.*Barbería/ }).click();
    for (const digit of "5049") await staff.getByRole("button", { name: digit, exact: true }).click();
    await staff.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(staff.getByText("Local cerrado por hoy", { exact: true })).toBeVisible();
    await expect(staff.getByRole("button", { name: /Cliente al paso/ })).toBeDisabled();
    await expect(staff.getByRole("button", { name: "Reabrir local" })).toHaveCount(0);
    expect((await staff.request.post("/api/panel/early-closure", { headers: { origin: baseURL! }, data: { action: "reopen" } })).status()).toBe(403);
    await page.getByRole("button", { name: /Terminar corte/ }).click();
    await expect(chair.getByRole("button", { name: "+ Al paso", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Reabrir local" }).click();
    await expect(chair.getByRole("button", { name: "+ Al paso", exact: true })).toBeEnabled();
    await staff.reload();
    await expect(staff.getByRole("button", { name: /Cliente al paso/ })).toBeEnabled();
  } finally {
    await context.close();
  }
});
