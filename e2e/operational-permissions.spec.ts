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
    await report.getByRole("button", { name: "Turno duplicado" }).click();
    await report.getByLabel("Nota (opcional)").fill("Se sentó por error");
    await report.getByRole("button", { name: "Enviar reporte" }).click();
    await expect(report).not.toBeVisible();
    await expect(staff.getByRole("status").filter({ hasText: "Error reportado al dueño." })).toBeVisible();
    await page.reload();
    const alerts = page.getByRole("region", { name: "Alertas y reportes pendientes" });
    await expect(alerts.getByText("Error reportado · Turno duplicado · Se sentó por error")).toBeVisible();
    await expect(alerts.getByRole("button", { name: "Anular corte" })).toBeVisible();
    await alerts.getByRole("button", { name: "Marcar revisado" }).click();
    await expect(alerts.getByText("Todo revisado.")).toBeVisible();
    await page.reload();
    await expect(alerts.getByText("Todo revisado.")).toBeVisible();
    await staff.getByRole("button", { name: "+1 en espera" }).click();
    await staff.getByRole("button", { name: "Eliminar", exact: true }).click();
    const removal = staff.getByRole("dialog", { name: "Eliminar turno en espera" });
    await removal.getByRole("button", { name: "Se fue sin esperar" }).click();
    await removal.getByRole("button", { name: "Confirmar eliminación" }).click();
    await expect(removal).not.toBeVisible();
    await expect(staff.getByText("Esperando (0 · ~0 min)")).toBeVisible();
    await page.reload();
    await expect(alerts.getByText("Se fue sin esperar", { exact: true })).toBeVisible();
    await alerts.getByRole("button", { name: "Marcar revisado" }).click();
    await expect(alerts.getByText("Todo revisado.")).toBeVisible();
    await staff.getByRole("button", { name: "+1 en espera" }).click();
    await expect(staff.getByText("Esperando (1 · ~50 min)")).toBeVisible();
    const waitingId = await withE2eDatabase(async (db) => (await db.query("SELECT id FROM waiting_queue WHERE staff_id = $1 AND status = 'WAITING'", [keyler])).rows[0].id);
    await page.goto("/panel/equipo");
    const profile = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Keyler", exact: true }) });
    const voidPermission = profile.getByRole("switch", { name: "Puede anular cortes en silla" });
    await voidPermission.click();
    await expect(voidPermission).toBeChecked();
    await expect(profile.getByText("Permiso actualizado")).toBeVisible();
    const queuePermission = profile.getByRole("switch", { name: "Puede quitar clientes de la espera" });
    await queuePermission.click();
    await expect(queuePermission).not.toBeChecked();
    await expect(profile.getByText("Permiso actualizado")).toBeVisible();
    expect((await staff.request.post("/api/panel/queue", { headers, data: { action: "remove", id: waitingId } })).status()).toBe(403);
    await staff.reload();
    await staff.getByRole("button", { name: "Eliminar", exact: true }).click();
    await staff.getByRole("dialog", { name: "Anular atención" }).getByRole("button", { name: "Confirmar anulación" }).click();
    await expect(staff.getByRole("button", { name: "Sentar siguiente", exact: false })).toBeEnabled();
    const audited = await withE2eDatabase(async (db) => (await db.query("SELECT status, voided_at IS NOT NULL AS audit, owner_alert_at IS NOT NULL AS alert FROM appointments WHERE id = $1", [cut])).rows[0]);
    expect(audited).toEqual({ status: "CANCELLED", audit: true, alert: true });
  } finally { await context.close(); }
});

test("la pausa por franja usa a. m. y p. m. y conserva las horas de 24 horas al guardar", async ({ page }) => {
  await page.goto("/panel/entrar");
  await page.getByText("Acceso de Luis con contraseña maestra", { exact: true }).click();
  await page.getByLabel("Clave").fill(PANEL_PASSWORD);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  const control = page.getByText("Nuevos cortes del local", { exact: true }).locator("..");
  await control.getByRole("button", { name: "Pausar nuevos cortes" }).click();
  await control.getByLabel("Franja horaria").check();
  await control.getByLabel("Desde", { exact: true }).fill("02:00");
  await control.getByLabel("Período de Desde", { exact: true }).selectOption("pm");
  await control.getByLabel("Hasta", { exact: true }).fill("03:30");
  await control.getByLabel("Período de Hasta", { exact: true }).selectOption("pm");
  await expect(control.getByLabel("Desde", { exact: true })).toHaveValue("02:00");
  await page.route("**/api/panel/capacity", (route) => route.fulfill({ json: { ok: true } }));
  const request = page.waitForRequest((req) => req.url().endsWith("/api/panel/capacity") && req.method() === "POST");
  await control.getByRole("button", { name: "Confirmar pausa" }).click();
  expect((await request).postDataJSON()).toEqual({ action: "pause", staffId: null, fromTime: "14:00", toTime: "15:30" });
});
