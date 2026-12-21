import { expect, test, type Page } from "@playwright/test";
import { resetCatalog, withE2eDatabase } from "./database";
import { loginOwner, seedBotBooking } from "./helpers";

test.beforeEach(() => resetCatalog());
test.afterAll(() => resetCatalog());

const tile = (page: Page, name: string) => page.getByRole("article").filter({ has: page.getByRole("heading", { name, exact: true }) });

async function remove(page: Page, name: string) {
  await tile(page, name).getByRole("button", { name: "Eliminar", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Confirmar eliminación" }).click();
  return dialog;
}

test("se elimina un servicio sin citas y un producto", async ({ page }) => {
  await loginOwner(page);
  await page.goto("/panel/servicios");
  await remove(page, "Fade");
  await expect(tile(page, "Fade")).toHaveCount(0);
  expect(await withE2eDatabase(async (db) => (await db.query("SELECT id FROM services WHERE name = 'Fade'")).rowCount)).toBe(0);
  await page.goto("/panel/productos");
  await remove(page, "Cera mate");
  await expect(tile(page, "Cera mate")).toHaveCount(0);
  expect(await withE2eDatabase(async (db) => (await db.query("SELECT id FROM products WHERE name = 'Cera mate'")).rowCount)).toBe(0);
});

test("una cita futura impide borrar el servicio y conserva el historial si se archiva después", async ({ page }) => {
  await seedBotBooking();
  await loginOwner(page);
  await page.goto("/panel/servicios");
  const dialog = await remove(page, "Corte clásico");
  await expect(dialog.getByRole("alert")).toContainText("1 citas futuras");
  await expect(dialog.getByRole("button", { name: "Ocultar" })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancelar" }).click();

  await withE2eDatabase(async (db) => {
    await db.query("UPDATE appointments SET starts_at = now() - interval '2 days', ends_at = now() - interval '2 days' + interval '30 minutes', status = 'COMPLETED'");
  });
  await remove(page, "Corte clásico");
  await expect(tile(page, "Corte clásico")).toHaveCount(0);
  expect(await withE2eDatabase(async (db) => (await db.query("SELECT s.active, s.deleted_at, aps.price_cents FROM services s JOIN appointment_services aps ON aps.service_id = s.id WHERE s.name = 'Corte clásico'")).rows[0])).toMatchObject({ active: false, deleted_at: expect.any(Date), price_cents: 3000 });
});
