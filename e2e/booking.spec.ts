import { expect, test } from "@playwright/test";
import { E2E_WHATSAPP, resetBookings, withE2eDatabase } from "./database";

const BOT = "http://localhost:3101";
const official = "https://wa.me/" + E2E_WHATSAPP.displayNumber;

test.beforeEach(() => resetBookings());

test("la reserva pública redirige al bot oficial y no crea una cita por abrir el enlace", async ({ page }) => {
  await page.route("https://wa.me/**", (route) => route.fulfill({ body: "WhatsApp de pruebas" }));
  for (const query of ["", "?paso=4&barbero=keyler&hora=ayer"]) {
    await page.goto(BOT + "/reservar" + query);
    await expect(page).toHaveURL(new RegExp("^" + official + "\\?text="));
    expect(new URL(page.url()).searchParams.get("text")).toBe("Hola, quiero reservar una cita");
    await expect(page.getByRole("button", { name: "Continuar" })).toHaveCount(0);
  }
  await withE2eDatabase(async (db) => expect((await db.query("SELECT id FROM appointments")).rowCount).toBe(0));
});

test("sin asistente disponible se muestra el aviso y es posible regresar al catálogo", async ({ page }) => {
  await page.goto("/reservar");
  await expect(page.getByRole("heading", { name: "Reservar por WhatsApp" })).toBeVisible();
  await expect(page.getByText("El asistente está temporalmente desconectado. Puedes volver a intentar más tarde.")).toBeVisible();
  await expect(page.getByRole("form")).toHaveCount(0);
  await page.getByRole("main").getByRole("link", { name: "Ver servicios" }).click();
  await expect(page).toHaveURL(/\/#servicios$/);
});

test("los servicios de Barbería y Spa abren el WhatsApp oficial con el servicio elegido", async ({ page }) => {
  await page.goto(BOT);
  for (const service of ["Fade", "Manicure de prueba"]) {
    const link = page.getByRole("link", { name: new RegExp(service) }).first();
    await expect(link).toHaveAttribute("href", new RegExp("^" + official));
    const href = new URL((await link.getAttribute("href"))!);
    expect(href.searchParams.get("text")).toContain(service);
  }
});
