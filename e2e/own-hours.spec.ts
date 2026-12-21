import { expect, test } from "@playwright/test";
import { PANEL_PASSWORD, resetCatalog, withE2eDatabase } from "./database";

test.afterEach(() => resetCatalog());

test("Luis configura su propio horario sin cambiar el del equipo", async ({ page }) => {
  await resetCatalog();
  await withE2eDatabase(async (db) => {
    await db.query("DELETE FROM business_hours");
    await db.query("INSERT INTO business_hours (weekday, open_minute, close_minute) SELECT d, 0, 1439 FROM generate_series(0, 6) AS d");
  });
  await page.goto("/panel/entrar");
  await page.getByText("Acceso de Luis con contraseña maestra", { exact: true }).click();
  await page.getByLabel("Clave").fill(PANEL_PASSWORD);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/panel$/);
  await page.goto("/panel/horario");
  await page.getByRole("combobox", { name: "Profesional", exact: true }).selectOption({ label: "Luis" });
  await page.getByRole("switch", { name: "Horario propio", exact: true }).click();
  await expect(page.getByRole("switch", { name: "Horario propio", exact: true })).toBeChecked();
  const ownHours = page.getByRole("region", { name: "Horario semanal propio" });
  await expect(ownHours).toBeVisible();
  const weekday = new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", weekday: "long" }).format(new Date());
  const day = ownHours.getByRole("form", { name: weekday, exact: false });
  await day.getByRole("switch").uncheck();
  await ownHours.getByRole("button", { name: "Guardar horario propio" }).click();
  await expect(day.getByText("Guardado.")).toBeVisible();

  await page.goto("/panel");
  const chair = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Silla 1 • Luis" }) });
  await expect(chair.getByRole("button", { name: "+ Al paso", exact: true })).toBeDisabled();

  await page.goto("/panel/horario");
  await page.getByRole("combobox", { name: "Profesional", exact: true }).selectOption({ label: "Luis" });
  await expect(page.getByRole("switch", { name: "Horario propio", exact: true })).toBeChecked();
  await page.getByRole("switch", { name: "Horario propio", exact: true }).click();
  await expect(page.getByRole("switch", { name: "Horario propio", exact: true })).not.toBeChecked();
  await expect(ownHours).toHaveCount(0);
  await expect(page.getByText("Hereda horario general", { exact: true })).toBeVisible();
  await page.goto("/panel");
  await expect(chair.getByRole("button", { name: "+ Al paso", exact: true })).toBeEnabled();
});
