import { expect, test } from "@playwright/test";
import { loginOwner } from "./helpers";
import { resetCatalog, withE2eDatabase } from "./database";
import { addDays, shopDateOf } from "../src/core/scheduling/availability";

test.beforeEach(() => resetCatalog());
test.afterEach(() => resetCatalog());

test("agenda un grupo seguido de forma atómica y muestra su indicador", async ({ page }) => {
  await withE2eDatabase(async (db) => {
    await db.query("DELETE FROM business_hours");
    await db.query("INSERT INTO business_hours (weekday, open_minute, close_minute) SELECT d, 540, 1260 FROM generate_series(0, 6) AS d");
  });
  await loginOwner(page, { agenda: false });
  await page.goto("/panel/reservar");
  await page.getByText("Agendar cita grupal (2–5 personas)", { exact: true }).click();
  const form = page.locator("details").filter({ hasText: "Agendar cita grupal (2–5 personas)" });
  await form.getByRole("combobox", { name: "Personas", exact: true }).selectOption("3");
  const fade = await form.getByRole("combobox", { name: "Servicio persona 1", exact: true }).getByRole("option", { name: /^Fade ·/ }).getAttribute("value");
  await form.getByRole("combobox", { name: "Servicio persona 1", exact: true }).selectOption(fade);
  await form.getByLabel("Día", { exact: true }).fill(addDays(shopDateOf(new Date()), 2));
  await form.getByRole("button", { name: "Consultar horarios del grupo" }).click();
  const lastTime = form.getByRole("button", { name: /^\d{2}:\d{2}$/ }).last();
  await expect(lastTime).toBeVisible();
  await lastTime.click();
  await form.getByLabel("Nombre del grupo").fill("Familia local");
  await form.getByRole("button", { name: "Confirmar grupo" }).click();
  await expect(form.getByText("Grupo registrado.")).toBeVisible();
  await form.getByRole("link", { name: "Ver en Agenda" }).click();
  await expect(page.getByText("Cierre 21:00", { exact: true })).toBeVisible();
  await expect(page.getByText(/Grupo 1\/3/).first()).toBeVisible();
  const rows = await withE2eDatabase(async (db) => (await db.query("SELECT group_id, barber_id, ends_at <= ((starts_at AT TIME ZONE 'America/Lima')::date + time '21:00') AT TIME ZONE 'America/Lima' AS fits FROM appointments WHERE customer_name LIKE 'Familia local%'")).rows);
  expect(rows).toHaveLength(3);
  expect(new Set(rows.map((row) => row.group_id)).size).toBe(1);
  expect(new Set(rows.map((row) => row.barber_id)).size).toBe(1);
  expect(rows.every((row) => row.fits)).toBe(true);
});
