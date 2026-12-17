import { expect, test } from "@playwright/test";
import { E2E_WHATSAPP, PANEL_PASSWORD, resetCatalog, withE2eDatabase } from "./database";

test("la portada prellena el profesional activo y el QR de espejo se descarga", async ({ page }) => {
  test.skip(process.env.PLAYWRIGHT_STATIONS !== "1", "Requiere el bot ficticio de estaciones.");
  await resetCatalog();
  await page.goto("/?profesional=jessi");
  const hero = page.locator("[data-hero]").getByRole("link", { name: "Reservar por WhatsApp" });
  await expect(hero).toHaveAttribute("href",
    `https://wa.me/${E2E_WHATSAPP.displayNumber}?text=${encodeURIComponent("Hola, quiero reservar una cita en Spa con Jessi")}`);
  await page.goto("/?barbero=inexistente");
  await expect(hero).toHaveAttribute("href",
    `https://wa.me/${E2E_WHATSAPP.displayNumber}?text=${encodeURIComponent("Hola, quiero reservar una cita")}`);

  await page.goto("/panel/entrar");
  await page.getByText("Acceso de Luis con contraseña maestra", { exact: true }).click();
  await page.getByLabel("Clave").fill(PANEL_PASSWORD);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  const stations = page.getByRole("region", { name: "Estaciones", exact: true });
  await expect(stations.getByRole("article")).toHaveCount(4);

  await stations.getByText("Enlace y QR · Jessi", { exact: true }).click();
  await stations.getByRole("button", { name: "QR para espejo" }).click();
  const qr = page.getByRole("dialog", { name: "Reserva con Jessi" });
  await expect(qr.getByRole("img")).toBeVisible();
  const download = page.waitForEvent("download");
  await qr.getByRole("link", { name: "Descargar PNG" }).click();
  expect((await download).suggestedFilename()).toBe("reserva-whatsapp.png");
  await qr.getByRole("button", { name: "Cerrar" }).click();

  const card = stations.getByRole("article").filter({ has: page.getByRole("heading", { name: "Silla 2 • Keyler" }) });
  await card.getByRole("button", { name: "+ Al paso", exact: true }).click();
  const walk = page.getByRole("dialog", { name: "Cliente al paso" });
  await walk.getByText("Fade", { exact: true }).click();
  await walk.getByRole("button", { name: /Sentar en silla ahora/ }).click();
  await expect(card.getByText("Cliente al paso", { exact: true }).first()).toBeVisible();
  await card.getByRole("button", { name: /Terminar corte/ }).click();
  await expect(page.getByText("Duración corta", { exact: true })).toBeVisible();
  const audit = await withE2eDatabase(async (db) => (await db.query(
    "SELECT source, status, short_duration_flag FROM appointments",
  )).rows);
  expect(audit).toEqual([{ source: "WALK_IN", status: "COMPLETED", short_duration_flag: true }]);
});
