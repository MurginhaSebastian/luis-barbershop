import { expect, test } from "@playwright/test";
import { PANEL_PASSWORD, resetCatalog, withE2eDatabase } from "./database";

const keyler = "10000000-0000-4000-8000-000000000002";
const pin = "5049";

test.beforeEach(async () => {
  await resetCatalog();
  await withE2eDatabase(async (db) => {
    await db.query("DELETE FROM business_hours");
    await db.query("INSERT INTO business_hours (weekday, open_minute, close_minute) SELECT d, 0, 1440 FROM generate_series(0, 6) AS d");
  });
});
test.afterEach(() => resetCatalog());

test("el dueño opera cada silla y pausa nuevos turnos sin afectar una atención en curso", async ({ page, baseURL }) => {
  await page.goto("/panel/entrar");
  await page.getByText("Acceso de Luis con contraseña maestra", { exact: true }).click();
  await page.getByLabel("Clave").fill(PANEL_PASSWORD);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Estaciones de hoy" })).toBeVisible();
  for (const { id, name } of [
    { id: "10000000-0000-4000-8000-000000000001", name: "Luis" }, { id: keyler, name: "Keyler" },
    { id: "10000000-0000-4000-8000-000000000004", name: "Miguel" }, { id: "10000000-0000-4000-8000-000000000003", name: "Jessi" },
  ]) {
    const response = await page.request.post("/api/panel/stations", { headers: { origin: baseURL! }, data: { action: "walk-in", staffId: id, customerName: `Prueba ${name}` } });
    expect(response.status()).toBe(200);
  }
  await page.reload();
  const chair = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Silla 2 • Keyler" }) });
  await chair.getByLabel("Servicio real", { exact: true }).selectOption({ label: "Fade" });
  await chair.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(chair.getByText("Servicio pendiente", { exact: true })).toHaveCount(0);
  await chair.getByText("Opciones", { exact: true }).click();
  await chair.getByRole("button", { name: "Pausar nuevos cortes" }).click();
  await chair.getByRole("button", { name: "Confirmar pausa" }).click();
  await expect(chair.getByText("Cupo lleno / Sin nuevos cortes")).toBeVisible();
  await expect(chair.getByRole("button", { name: "✓ Terminar corte" })).toBeEnabled();
  const station = page.getByRole("region", { name: "Estaciones" }).locator(":scope > div").filter({ has: chair });
  await expect(station.getByRole("button", { name: "+1 en espera" })).toBeDisabled();
  await expect(station.getByRole("button", { name: "+ Varios" })).toBeDisabled();
  await chair.getByRole("button", { name: "✓ Terminar corte" }).click();
  await expect(chair.getByRole("button", { name: "+ Al paso" })).toBeDisabled();
  if (!await chair.getByRole("button", { name: "Reanudar cortes" }).isVisible()) await chair.getByText("Opciones", { exact: true }).click();
  await chair.getByRole("button", { name: "Reanudar cortes" }).click();
  await expect(station.getByRole("button", { name: "+1 en espera" })).toBeEnabled();
  for (const name of ["Luis", "Miguel", "Jessi"]) {
    const target = page.getByRole("article").filter({ has: page.getByRole("heading", { name: new RegExp(`• ${name}$`) }) });
    await target.getByRole("button", { name: "Eliminar", exact: true }).click();
    await page.getByRole("dialog", { name: "Anular atención" }).getByRole("button", { name: "Confirmar anulación" }).click();
    await expect(target.getByText(`Prueba ${name}`, { exact: true })).toHaveCount(0);
  }
  const rows = await withE2eDatabase(async (db) => (await db.query("SELECT status, voided_at IS NOT NULL AS audit FROM appointments ORDER BY customer_name")).rows);
  expect(rows.filter((row) => row.status === "CANCELLED" && row.audit)).toHaveLength(3);
});

test("los permisos de anulación y espera se aplican en el servidor y muestran reportes al dueño", async ({ page, browser, baseURL }) => {
  await page.goto("/panel/entrar");
  await page.getByText("Acceso de Luis con contraseña maestra", { exact: true }).click();
  await page.getByLabel("Clave").fill(PANEL_PASSWORD);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Estaciones de hoy" })).toBeVisible();
  const headers = { origin: baseURL! };
  expect((await page.request.post("/api/panel/equipo", { headers, data: { type: "pin", id: keyler, pin, method: "password", credential: PANEL_PASSWORD } })).status()).toBe(200);
  const context = await browser.newContext({ baseURL });
  try {
    const staff = await context.newPage();
    await staff.goto("/panel/entrar");
    await staff.getByRole("button", { name: /Keyler.*Barbería/ }).click();
    for (const digit of pin) await staff.getByRole("button", { name: digit, exact: true }).click();
    await staff.getByRole("button", { name: "Entrar", exact: true }).click();
    await staff.getByRole("button", { name: /Cliente al paso/ }).click();
    await staff.getByRole("button", { name: /Sentar en silla ahora/ }).click();
    await expect(staff.getByRole("button", { name: "Reportar error" })).toBeVisible();
    const cut = await withE2eDatabase(async (db) => (await db.query("SELECT id FROM appointments WHERE status = 'IN_PROGRESS' AND barber_id = $1", [keyler])).rows[0].id);
    const command = { action: "void", staffId: keyler, appointmentId: cut };
    expect((await staff.request.post("/api/panel/stations", { headers, data: command })).status()).toBe(403);
    await staff.getByRole("button", { name: "Reportar error" }).click();
    const report = staff.getByRole("dialog", { name: "Reportar error" });
    await report.getByLabel("Motivo (opcional)").fill("Se sentó por error");
    await report.getByRole("button", { name: "Enviar reporte" }).click();
    await page.reload();
    await expect(page.getByText("Error reportado · Se sentó por error").first()).toBeVisible();
    await staff.getByRole("button", { name: "+1 en espera" }).click();
    await expect(staff.getByText("Esperando (1 · ~45 min)")).toBeVisible();
    const waitingId = await withE2eDatabase(async (db) => (await db.query("SELECT id FROM waiting_queue WHERE staff_id = $1", [keyler])).rows[0].id);
    await page.goto("/panel/equipo");
    const profile = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Keyler", exact: true }) });
    await profile.getByText("Editar perfil", { exact: true }).click();
    await profile.getByLabel("Permitir anular cortes activos o completados").check();
    await profile.getByLabel("Permitir eliminar turnos en espera").uncheck();
    await profile.getByRole("button", { name: "Guardar perfil" }).click();
    await expect(profile.getByText("Perfil guardado.")).toBeVisible();
    expect((await staff.request.post("/api/panel/queue", { headers, data: { action: "remove", id: waitingId } })).status()).toBe(403);
    await staff.reload();
    await staff.getByRole("button", { name: "Eliminar", exact: true }).click();
    await staff.getByRole("dialog", { name: "Anular atención" }).getByRole("button", { name: "Confirmar anulación" }).click();
    await expect(staff.getByRole("button", { name: "Sentar siguiente", exact: false })).toBeEnabled();
    const audited = await withE2eDatabase(async (db) => (await db.query("SELECT status, voided_at IS NOT NULL AS audit, owner_alert_at IS NOT NULL AS alert FROM appointments WHERE id = $1", [cut])).rows[0]);
    expect(audited).toEqual({ status: "CANCELLED", audit: true, alert: true });
  } finally { await context.close(); }
});
