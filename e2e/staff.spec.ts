import { expect, test } from "@playwright/test";
import { PANEL_PASSWORD, resetCatalog } from "./database";

test.beforeEach(() => resetCatalog());

test("Luis asigna el PIN, el equipo entra a su silla y el cambio cierra su sesión", async ({ page, browser, baseURL }) => {
  const origin = baseURL!;
  await page.goto("/panel/entrar");
  await expect(page.getByRole("button", { name: /Jessi.*Spa/u })).toBeVisible();
  await page.getByText("Acceso de Luis con contraseña maestra", { exact: true }).click();
  await page.getByLabel("Clave").fill(PANEL_PASSWORD);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/panel$/u);
  await page.goto("/panel/reservar");
  const slotsRequest = page.waitForRequest((request) =>
    request.method() === "POST" && request.url().includes("/panel/reservar") && !!request.headers()["next-action"]);
  await page.getByRole("button", { name: /^Fade / }).click();
  const ownerRequest = await slotsRequest;
  await page.getByRole("link", { name: "Equipo y Accesos" }).click();
  const navigation = page.getByRole("navigation", { name: "Secciones del panel" });
  await expect(navigation.getByRole("link", { name: "Barberos" })).toHaveCount(0);
  await expect(navigation.getByRole("link", { name: "Reservar" })).toHaveCount(0);
  await expect(navigation.getByRole("link", { name: "Mi silla" })).toHaveCount(0);
  await page.goto("/panel/barberos");
  await expect(page).toHaveURL(/\/panel\/equipo$/u);

  const keyler = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Keyler" }) });
  await expect(keyler.getByRole("heading", { name: "Mi Enlace y QR de WhatsApp" })).toBeVisible();
  await keyler.getByText("Asignar PIN", { exact: true }).click();
  await expect(keyler.getByText(/Generar PIN/)).toHaveCount(0);
  const pin = "5049";
  await keyler.getByLabel("Nuevo PIN de 4 dígitos").fill(pin);
  await keyler.getByLabel("Confirmar como Luis").selectOption("password");
  await keyler.getByLabel("Contraseña maestra", { exact: true }).fill(PANEL_PASSWORD);
  await keyler.getByRole("button", { name: "Guardar PIN" }).click();
  const modal = page.getByRole("dialog", { name: "PIN guardado" });
  await expect(modal).toBeVisible();
  await expect(modal).not.toContainText(pin);
  await modal.getByRole("button", { name: "Cerrar" }).click();
  await expect(modal).toHaveCount(0);

  const staffContext = await browser.newContext({ baseURL: origin });
  try {
    const staff = await staffContext.newPage();
    await staff.goto("/panel/entrar");
    await staff.getByRole("button", { name: /Keyler.*Barbería/u }).click();
    for (const digit of pin) await staff.getByRole("button", { name: digit, exact: true }).click();
    await staff.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(staff).toHaveURL(/\/panel\/mi-silla$/u);
    await expect(staff.getByRole("heading", { name: "Keyler", exact: true })).toBeVisible();
    await expect(staff.getByText("Mi silla · Barbería")).toBeVisible();
    await expect(staff.getByRole("link", { name: "Equipo y Accesos" })).toHaveCount(0);
    await staff.goto("/panel/equipo");
    await expect(staff).toHaveURL(/\/panel\/mi-silla$/u);
    const blocked = await staff.request.post("/api/panel/equipo", { headers: { origin }, data: { role: "OWNER" } });
    expect(blocked.status()).toBe(403);
    const ownerHeaders = ownerRequest.headers();
    const manual = await staff.request.post(ownerRequest.url(), {
      headers: { origin, "next-action": ownerHeaders["next-action"], "content-type": ownerHeaders["content-type"], accept: "text/x-component" },
      data: ownerRequest.postDataBuffer()!,
    });
    expect(manual.status()).toBe(403);

    await expect(keyler.getByText("Cambiar PIN", { exact: true })).toBeVisible();
    if (!await keyler.getByRole("button", { name: "Guardar PIN" }).isVisible()) await keyler.getByText("Cambiar PIN", { exact: true }).click();
    await keyler.getByLabel("Nuevo PIN de 4 dígitos").fill("5179");
    await keyler.getByLabel("Confirmar como Luis").selectOption("password");
    await keyler.getByLabel("Contraseña maestra", { exact: true }).fill(PANEL_PASSWORD);
    await keyler.getByRole("button", { name: "Guardar PIN" }).click();
    await expect(modal).toBeVisible();
    await modal.getByRole("button", { name: "Cerrar" }).click();
    await staff.reload();
    await expect(staff).toHaveURL(/\/panel\/entrar$/u);
  } finally {
    await staffContext.close();
  }
});
