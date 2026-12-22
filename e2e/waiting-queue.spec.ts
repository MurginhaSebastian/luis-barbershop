import { expect, test } from "@playwright/test";
import { PANEL_PASSWORD, resetCatalog, withE2eDatabase } from "./database";

test.afterEach(async () => {
  await withE2eDatabase((db) => db.query("DELETE FROM waiting_queue"));
  await resetCatalog();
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
  await station.getByRole("button", { name: "+ En espera", exact: true }).click();
  const modal = page.getByRole("dialog", { name: "En espera", exact: true });
  await modal.getByRole("button", { name: "3", exact: true }).click();
  await modal.getByLabel("Nombre (opcional)").fill("Familia");
  await modal.getByRole("button", { name: "Agregar a espera" }).click();
  await expect(station.getByText("3 en espera · ~1h 30m")).toBeVisible();
  await station.getByRole("button", { name: /Sentar siguiente/ }).click();
  await expect(station.getByText(/2 en espera/)).toBeVisible();
  const finish = station.getByRole("button", { name: /Terminar corte/ });
  await expect(finish).toBeDisabled();
  await station.getByLabel("Servicio real").selectOption({ label: "Fade" });
  await finish.click();
  await expect(finish).toHaveCount(0);
  await expect(station.getByText("Atención terminada. Hay clientes en espera. Puedes sentar al siguiente.")).toBeVisible();
  await expect(station.getByRole("button", { name: /Sentar siguiente/ })).toBeVisible();
  const [appointment] = await withE2eDatabase(async (db) => (await db.query(
    "SELECT status, is_service_pending_definition FROM appointments WHERE customer_name LIKE 'Familia%'",
  )).rows);
  expect(appointment).toEqual({ status: "COMPLETED", is_service_pending_definition: false });
});
