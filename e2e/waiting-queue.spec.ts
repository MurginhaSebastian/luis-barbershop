import { expect, test } from "@playwright/test";
import { PANEL_PASSWORD, resetCatalog, withE2eDatabase } from "./database";
import { loginOwner } from "./helpers";
import { limaMinuteOfDay } from "../src/presentation/lib/timeline";

test.afterEach(async () => {
  await withE2eDatabase((db) => db.query("DELETE FROM waiting_queue"));
  await resetCatalog();
});

test("un servicio activo nuevo aparece como chip y advierte si ya no cabe antes del cierre", async ({ page }) => {
  await resetCatalog();
  const minutes = limaMinuteOfDay(new Date().toISOString());
  const close = Math.min(1440, minutes + 115);
  // Si se ejecuta en los últimos minutos del día, la regla ya está cubierta con reloj fijo en integración.
  expect(close - minutes).toBeGreaterThanOrEqual(105);
  await withE2eDatabase(async (db) => {
    await db.query("DELETE FROM business_hours");
    await db.query("INSERT INTO business_hours (weekday, open_minute, close_minute) SELECT d, 0, $1 FROM generate_series(0, 6) AS d", [close]);
    await db.query("INSERT INTO services (id, name, duration_minutes, price_cents, area) VALUES ($1, 'Degradado + Barba', 80, 4500, 'barberia')", [crypto.randomUUID()]);
  });
  await loginOwner(page, { agenda: false });
  const station = page.getByRole("region", { name: "Estaciones", exact: true }).locator(":scope > div").first();
  await station.getByRole("button", { name: "+1 en espera" }).click();
  await station.getByRole("button", { name: "+1 en espera" }).click();
  await expect(station.getByText("Esperando (2 · ~90 min)")).toBeVisible();
  await expect(station.getByRole("button", { name: "+1 en espera" })).toBeDisabled();
  await station.getByRole("button", { name: "Por definir · 45 min" }).first().click();
  const newService = station.getByRole("button", { name: "Degradado + Barba · 80 min" });
  await expect(newService).toBeVisible();
  await newService.click();
  await expect(station.getByRole("alert")).toContainText(/cierre|tiempo/i);
  await station.getByRole("button", { name: "Eliminar", exact: true }).last().click();
  await page.getByRole("dialog", { name: "Eliminar turno en espera" }).getByRole("button", { name: "Confirmar eliminación" }).click();
  await expect(station.getByText("Esperando (1 · ~45 min)")).toBeVisible();
  await station.getByRole("button", { name: "Por definir · 45 min" }).click();
  await newService.click();
  await expect(station.getByText("Esperando (1 · ~80 min)")).toBeVisible();
});

test("agrega tres clientes por definir, sienta uno y exige el servicio real", async ({ page }) => {
  await resetCatalog();
  await withE2eDatabase(async (db) => {
    await db.query("DELETE FROM business_hours");
    await db.query("INSERT INTO business_hours (weekday, open_minute, close_minute) SELECT d, 0, 1440 FROM generate_series(0, 6) AS d");
  });
  await page.goto("/panel/entrar");
  await page.getByText("Acceso de Luis con contraseña maestra", { exact: true }).click();
  await page.getByLabel("Clave").fill(PANEL_PASSWORD);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  const station = page.getByRole("region", { name: "Estaciones", exact: true }).locator(":scope > div").first();
  await station.getByRole("button", { name: "+ Varios", exact: true }).click();
  const modal = page.getByRole("dialog", { name: "Agregar varios turnos", exact: true });
  await modal.getByRole("button", { name: "3", exact: true }).click();
  await modal.getByLabel("Nombre (opcional)").fill("Familia");
  await modal.getByRole("button", { name: "Agregar a espera" }).click();
  await expect(station.getByText("Esperando (3 · ~135 min)")).toBeVisible();
  const card = station.getByRole("article");
  await expect(card.getByText("Siguiente listo")).toBeVisible();
  await expect(card.getByRole("button", { name: /Sentar siguiente/ })).toHaveCount(1);
  await expect(card.getByRole("button", { name: "Atender otro antes" })).toBeVisible();
  page.once("dialog", (dialog) => dialog.dismiss());
  await card.getByRole("button", { name: "Atender otro antes" }).click();
  await expect(page.getByRole("dialog", { name: "Cliente al paso" })).not.toBeVisible();
  await station.getByRole("button", { name: "+1 en espera" }).click();
  await expect(station.getByText("Esperando (4 · ~180 min)")).toBeVisible();
  await page.getByRole("link", { name: "Calendario", exact: true }).click();
  await expect(page.getByRole("group", { name: /En espera Familia/ })).toHaveCount(3);
  await page.getByRole("link", { name: "Estaciones de hoy", exact: true }).click();
  await station.getByRole("button", { name: /Sentar siguiente/ }).click();
  await expect(station.getByText(/Esperando \(3 · ~135 min\)/)).toBeVisible();
  const finish = station.getByRole("button", { name: /Terminar corte/ });
  await expect(finish).toBeEnabled();
  await finish.click();
  const finishDialog = page.getByRole("dialog", { name: "Definir servicio y terminar" });
  await expect(finishDialog.getByRole("button", { name: "Confirmar y terminar" })).toBeDisabled();
  await finishDialog.getByLabel("Servicio real").selectOption({ label: "Cejas" });
  await finishDialog.getByRole("button", { name: "Confirmar y terminar" }).click();
  await expect(finish).toHaveCount(0);
  await expect(station.getByText("Atención terminada. Hay clientes en espera. Puedes sentar al siguiente.")).toBeVisible();
  await expect(station.getByRole("button", { name: "Sentar ahora" })).toBeVisible();
  await expect(station.getByRole("button", { name: /Sentar siguiente/ })).toBeVisible();
  const [appointment] = await withE2eDatabase(async (db) => (await db.query(
    "SELECT a.status, a.is_service_pending_definition, s.name, s.duration_minutes, s.price_cents FROM appointments a JOIN appointment_services s ON s.appointment_id = a.id WHERE a.customer_name LIKE 'Familia%'",
  )).rows);
  expect(appointment).toEqual({ status: "COMPLETED", is_service_pending_definition: false, name: "Cejas", duration_minutes: 15, price_cents: 1000 });
});
