import { expect, test } from "@playwright/test";
import { resetCatalog, withE2eDatabase } from "./database";
import { loginOwner, seedBotBooking } from "./helpers";
import { addDays, shopDateOf } from "../src/core/scheduling/availability";

test.beforeEach(() => resetCatalog());
test.afterEach(() => resetCatalog());

test("ausencia rápida y reactivación desde Equipo", async ({ page }) => {
  await loginOwner(page);
  await page.goto("/panel/equipo");
  const card = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Keyler", exact: true }) });
  await card.getByLabel("Opciones de ausencia de Keyler").click();
  await card.getByRole("button", { name: "Marcar ausente hoy" }).click();
  await page.getByRole("button", { name: "Revisar ausencia" }).click();
  await expect(card.getByText("Ausente hoy", { exact: true })).toBeVisible();
  const reactivate = card.getByRole("button", { name: "Reactivar hoy" });
  if (!(await reactivate.isVisible())) await card.getByLabel("Opciones de ausencia de Keyler").click();
  await reactivate.click();
  await expect(card.getByText("Ausente hoy", { exact: true })).toHaveCount(0);
});

test("permiso anticipado en rango advierte cita existente antes de confirmar", async ({ page }) => {
  const date = addDays(shopDateOf(new Date()), 3);
  await seedBotBooking({ barber: "Keyler", name: "Cliente con permiso", date });
  await loginOwner(page);
  await page.goto("/panel/equipo");
  const card = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Keyler", exact: true }) });
  await card.getByLabel("Opciones de ausencia de Keyler").click();
  await card.getByRole("button", { name: "Programar permiso" }).click();
  const form = page.getByRole("form", { name: "Añadir bloqueo" });
  await form.getByLabel("Desde").fill(date);
  await form.getByLabel("Hasta").fill(addDays(date, 1));
  await form.getByRole("button", { name: "Añadir bloqueo" }).click();
  await expect(form.getByText(/Cliente con permiso/)).toBeVisible();
  await withE2eDatabase(async (db) => {
    expect((await db.query("SELECT 1 FROM schedule_blocks")).rowCount).toBe(0);
  });
  await form.getByRole("button", { name: "Confirmar bloqueo" }).click();
  await expect(form).toHaveCount(0);
  await withE2eDatabase(async (db) => {
    expect((await db.query("SELECT 1 FROM schedule_blocks")).rowCount).toBe(1);
    expect((await db.query("SELECT 1 FROM appointments WHERE customer_name = 'Cliente con permiso' AND status IN ('PENDING', 'CONFIRMED')")).rowCount).toBe(1);
  });
});
