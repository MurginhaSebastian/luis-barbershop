import { expect, type Page, test } from "@playwright/test";
import sharp from "sharp";
import { PANEL_PASSWORD, resetCatalog, withE2eDatabase } from "./database";

test.beforeEach(() => resetCatalog());
test.afterAll(() => resetCatalog());

async function login(page: Page) {
  await page.goto("/panel/entrar");
  await page.getByText("Acceso de Luis con contraseña maestra", { exact: true }).click();
  await page.getByLabel("Clave").fill(PANEL_PASSWORD);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("heading", { name: "Agenda", level: 1 })).toBeVisible();
}

/** Una foto de móvil de verdad: grande y con metadatos. */
const phonePhoto = async () =>
  sharp({ create: { width: 2400, height: 1800, channels: 3, background: { r: 140, g: 90, b: 50 } } })
    .withExif({ IFD0: { Make: "Teléfono de prueba", Copyright: "Dueño" } })
    .jpeg()
    .toBuffer();

const storedImages = () =>
  withE2eDatabase(async (db) => (await db.query("SELECT data->'images' AS images FROM site_settings")).rows[0]?.images ?? {});

async function uploadTo(page: Page, slot: string, file: { name: string; mimeType: string; buffer: Buffer }) {
  await page.goto("/panel/web");
  const form = page.getByRole("form", { name: `Subir foto: ${slot}` });
  await form.getByLabel(/Nueva foto/).setInputFiles(file);
  await form.getByRole("button", { name: "Subir foto" }).click();
  return form;
}

test("una foto subida se ve en la portada, reducida a WebP y sin metadatos", async ({ page, request }) => {
  await login(page);
  const form = await uploadTo(page, "Portada", { name: "local.jpg", mimeType: "image/jpeg", buffer: await phonePhoto() });
  await expect(form.getByText("Foto actualizada")).toBeVisible();

  const { hero } = await storedImages();
  expect(hero).toMatch(/^\/imagenes\/[0-9a-f-]{36}\.webp$/);

  const served = await request.get(hero);
  expect(served.headers()["content-type"]).toBe("image/webp");
  const meta = await sharp(await served.body()).metadata();
  expect(meta.format).toBe("webp");
  expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBe(1600);
  expect(meta.exif).toBeUndefined();

  await page.goto("/");
  const heroImage = page.locator("section").first().locator("img").first();
  await expect(heroImage).toHaveAttribute("src", new RegExp(encodeURIComponent(hero)));
  expect(await heroImage.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
});

test("un archivo que no es foto se rechaza aunque se llame .jpg", async ({ page }) => {
  await login(page);
  const form = await uploadTo(page, "Portada", {
    name: "foto.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from("<html><script>alert(1)</script></html>"),
  });
  await expect(form.getByRole("alert")).toContainText("JPG, PNG o WebP");
  expect(await storedImages()).toEqual({});
});

async function editCatalog(page: Page, section: "servicios" | "productos", name: string) {
  await page.goto(`/panel/${section}`);
  await page.getByRole("article").filter({ has: page.getByRole("heading", { name, exact: true }) }).getByRole("button", { name: "Editar" }).click();
  return page.getByRole("form", { name });
}

test("la foto y descripción de un servicio se editan juntas y se pueden quitar", async ({ page }) => {
  await login(page);
  let form = await editCatalog(page, "servicios", "Fade");
  await form.getByLabel("Descripción").fill("Degradado detallado.");
  await form.getByLabel(/Nueva foto/).setInputFiles({ name: "fade.png", mimeType: "image/png", buffer: await sharp(await phonePhoto()).png().toBuffer() });
  await expect(form.getByText("fade.png")).toBeVisible();
  await expect(form.getByAltText("Vista previa de la foto")).toHaveAttribute("src", /^blob:/);
  await form.getByRole("button", { name: "Guardar" }).click();
  await expect(form.getByText("Guardado.")).toBeVisible();

  await page.goto("/");
  const tile = page.getByRole("article").filter({ has: page.getByRole("link", { name: /Fade/ }) });
  await expect(tile.locator("img")).toHaveAttribute("src", /%2Fimagenes%2F/);
  await expect(tile).toContainText("Degradado detallado.");

  form = await editCatalog(page, "servicios", "Fade");
  await form.getByRole("button", { name: "Volver a la foto de ejemplo" }).click();
  await form.getByRole("button", { name: "Guardar" }).click();
  await expect(form.getByText("Guardado.")).toBeVisible();
  await page.goto("/");
  await expect(tile.locator("img")).toHaveAttribute("src", /maquina\.jpg/);
});

test("la foto de un producto se ve en su tarjeta de la portada y se puede quitar", async ({ page }) => {
  await login(page);
  let form = await editCatalog(page, "productos", "Cera mate");
  await form.getByLabel(/Nueva foto/).setInputFiles({ name: "cera.jpg", mimeType: "image/jpeg", buffer: await phonePhoto() });
  await form.getByRole("button", { name: "Guardar" }).click();
  await expect(form.getByText("Guardado.")).toBeVisible();
  const card = () => page.locator("#productos li").filter({ hasText: "Cera mate" });
  await page.goto("/");
  await expect(card().locator("img")).toHaveAttribute("src", /%2Fimagenes%2F|\/imagenes\//);
  form = await editCatalog(page, "productos", "Cera mate");
  await form.getByRole("button", { name: "Quitar foto" }).click();
  await form.getByRole("button", { name: "Guardar" }).click();
  await expect(form.getByText("Guardado.")).toBeVisible();
  await page.goto("/");
  await expect(card().locator("img")).toHaveCount(0);
});

test("un nuevo servicio de spa admite foto y descripción y Web solo tiene fotos de portada", async ({ page }) => {
  await login(page);
  await page.goto("/panel/servicios");
  await page.getByRole("button", { name: "Nuevo servicio" }).click();
  const form = page.getByRole("form", { name: "Añadir servicio" });
  await form.getByLabel("Nombre").fill("Manicure especial");
  await form.getByLabel("Descripción").fill("Cuidado de uñas.");
  await form.getByLabel("Duración (minutos)").fill("30");
  await form.getByLabel("Precio (S/)").fill("30");
  await form.getByLabel("Área").selectOption("spa");
  await form.getByLabel(/Nueva foto/).setInputFiles({ name: "mani.jpg", mimeType: "image/jpeg", buffer: await phonePhoto() });
  await form.getByRole("button", { name: "Añadir" }).click();
  await expect(form.getByText("Guardado.")).toBeVisible();
  await page.goto("/");
  await expect(page.locator("#para-ellas").getByRole("link", { name: /Manicure especial/ }).locator("img")).toHaveAttribute("src", /%2Fimagenes%2F|\/imagenes\//);

  await page.goto("/panel/web");
  const photos = page.getByRole("region", { name: "Fotos" });
  await expect(photos.getByRole("listitem")).toHaveCount(3);
  await expect(photos.getByRole("heading", { level: 3 })).toHaveText(["Portada", "Nosotros", "Cierre de la portada"]);
  await expect(photos.getByRole("link", { name: "Servicios" })).toBeVisible();
});

test("la ruta de fotos no sirve nada fuera de su carpeta", async ({ request }) => {
  for (const path of ["/imagenes/..%2F..%2Fpackage.json", "/imagenes/..%5C.env", "/imagenes/noexiste.webp", "/imagenes/%2e%2e%2f.env"]) {
    expect((await request.get(path)).status(), path).toBe(404);
  }
});
