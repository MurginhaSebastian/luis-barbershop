import { expect, test } from "@playwright/test";
import { loginOwner } from "./helpers";
import { resetCatalog, withE2eDatabase } from "./database";
import { addDays, shopDateOf } from "../src/core/scheduling/availability";

test.beforeEach(() => resetCatalog());
test.afterEach(() => resetCatalog());

test("el mismo complemento de 15 min aparece en Servicios y en los dos modos de reserva", async ({ page }) => {
  await withE2eDatabase((db) => db.query("UPDATE services SET duration_minutes = 15 WHERE name = 'Perfilado de barba'"));
  await loginOwner(page, { agenda: false });
  await page.goto("/panel/servicios");
  const card = page.getByRole("article").filter({ hasText: "Perfilado de barba" });
  await expect(card.getByText(/15 min/)).toBeVisible();
  await page.goto("/panel/reservar");
  await expect(page.getByRole("button", { name: /Perfilado de barba.*15 min/i })).toBeVisible();
  await page.getByRole("button", { name: "Grupo (2–5)" }).click();
  await expect(page.getByRole("combobox", { name: "Servicio persona 1" }).getByRole("option", { name: "Perfilado de barba · 15 min" })).toHaveCount(1);
  await expect(page.getByRole("combobox", { name: "Servicio persona 1" }).getByRole("option", { name: "Por definir · 45 min" })).toHaveCount(1);
});

test("agenda un grupo seguido de forma atómica y muestra su indicador", async ({ page }) => {
  await withE2eDatabase(async (db) => {
    await db.query("DELETE FROM business_hours");
    await db.query("INSERT INTO business_hours (weekday, open_minute, close_minute) SELECT d, 540, 1260 FROM generate_series(0, 6) AS d");
  });
  await loginOwner(page, { agenda: false });
  await page.goto("/panel/reservar");
  await expect(page.getByRole("group", { name: "Tipo de cita" }).getByRole("button", { name: "Individual" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("o atenciones de paso", { exact: false })).toHaveCount(0);
  await page.getByRole("button", { name: "Grupo (2–5)" }).click();
  const form = page.getByRole("form", { name: "Reservar cita grupal" });
  await expect(form).toBeVisible();
  await expect(page.getByText("Agendar cita grupal (2–5 personas)", { exact: true })).toHaveCount(0);
  await form.getByRole("combobox", { name: "Personas", exact: true }).selectOption("3");
  const fade = await form.getByRole("combobox", { name: "Servicio persona 1", exact: true }).getByRole("option", { name: /^Fade ·/ }).getAttribute("value");
  await form.getByRole("combobox", { name: "Servicio persona 1", exact: true }).selectOption(fade);
  await form.getByLabel("Día", { exact: true }).fill(addDays(shopDateOf(new Date()), 2));
  await form.getByRole("button", { name: "Consultar horarios del grupo" }).click();
  const lastTime = form.getByRole("button", { name: /^\d{2}:\d{2}$/ }).last();
  await expect(lastTime).toBeVisible();
  const times = await form.getByRole("button", { name: /^\d{2}:\d{2}$/ }).allTextContents();
  expect(times.every((time) => Number(time.split(":")[0]) >= 9 && Number(time.split(":")[1]) % 15 === 0)).toBe(true);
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
  await page.getByRole("button", { name: /Familia local/ }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/Total del grupo/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancelar solo esta" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancelar todo el grupo" })).toBeVisible();
  await dialog.getByRole("button", { name: /Grupo 2\/3/ }).click();
  page.once("dialog", (confirmation) => confirmation.accept());
  await dialog.getByRole("button", { name: "Cancelar solo esta" }).click();
  await expect.poll(async () => (await withE2eDatabase((db) => db.query("SELECT COUNT(*)::int AS count FROM appointments WHERE customer_name LIKE 'Familia local%' AND status='CANCELLED'"))).rows[0].count).toBe(1);
  await dialog.getByRole("button", { name: /Grupo 1\/3/ }).click();
  page.once("dialog", (confirmation) => confirmation.accept());
  await dialog.getByRole("button", { name: "Cancelar todo el grupo" }).click();
  await expect.poll(async () => (await withE2eDatabase((db) => db.query("SELECT COUNT(*)::int AS count FROM appointments WHERE customer_name LIKE 'Familia local%' AND status='CANCELLED'"))).rows[0].count).toBe(3);
});
