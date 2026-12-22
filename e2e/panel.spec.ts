import AxeBuilder from "@axe-core/playwright";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { PANEL_PASSWORD, resetBookings, seedAgendaDay as seedDay, withE2eDatabase } from "./database";

const todayTitle = () =>
  new Date().toLocaleDateString("es-PE", { timeZone: "America/Lima", day: "numeric", month: "long", year: "numeric" });
import { openFirstPending, pendingCards, pendingList, seedBotBooking } from "./helpers";

test.beforeEach(async ({ context }) => {
  await resetBookings();
  await context.route("https://wa.me/**", (route) => route.fulfill({ body: "WhatsApp simulado" }));
});

async function login(page: Page) {
  await page.goto("/panel/entrar");
  await page.getByText("Acceso de Luis con contraseña maestra", { exact: true }).click();
  await page.getByLabel("Clave").fill(PANEL_PASSWORD);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/panel$/);
  await page.goto("/panel?vista=dia");
  await expect(page.getByRole("heading", { name: "Agenda", level: 1 })).toBeVisible();
}

const statuses = () =>
  withE2eDatabase(async (db) => (await db.query("SELECT status FROM appointments")).rows.map((r) => r.status));

/** Acción que abre WhatsApp en otra pestaña: devuelve el mensaje que llevaba. */
async function whatsappMessage(context: BrowserContext, click: () => Promise<void>) {
  const [popup] = await Promise.all([context.waitForEvent("page"), click()]);
  const text = new URL(popup.url()).searchParams.get("text");
  await popup.close();
  return text;
}

test("agenda muestra citas de grupo y cliente sin WhatsApp", async ({ page }) => {
  const day = await seedDay();
  await withE2eDatabase(async (db) => {
    await db.query("UPDATE appointments SET group_id = '50000000-0000-4000-8000-000000000001' WHERE customer_name IN ('Cliente largo', 'Cliente de Keyler')");
    await db.query("UPDATE customers SET phone = NULL WHERE name = 'Cliente largo'");
  });
  await login(page);
  await page.goto(`/panel?vista=dia&dia=${day}`);
  await expect(page.getByText(/Grupo 1\/2|Grupo 2\/2/).first()).toBeVisible();
  await page.getByRole("button", { name: /Cliente largo/ }).first().click();
  await expect(page.getByText("Sin WhatsApp", { exact: true })).toBeVisible();
});

test.describe("acceso", () => {
  test("sin sesión no se ve la agenda", async ({ page }) => {
    await page.goto("/panel");
    await expect(page).toHaveURL(/\/panel\/entrar$/);
    await expect(page.getByRole("heading", { name: "Por confirmar" })).toHaveCount(0);
  });

  test("la clave equivocada no entra y la correcta sí; cerrar sesión cierra de verdad", async ({ page }) => {
    await page.goto("/panel/entrar");
    await page.getByText("Acceso de Luis con contraseña maestra", { exact: true }).click();
    await page.getByLabel("Clave").fill("clave-equivocada");
    await page.getByRole("button", { name: "Entrar" }).click();
    await expect(page.getByText("La clave no es correcta.")).toBeVisible();

    await login(page);
    await page.getByRole("button", { name: "Cerrar sesión" }).click();
    await expect(page).toHaveURL(/\/panel\/entrar$/);
    await page.goto("/panel");
    await expect(page).toHaveURL(/\/panel\/entrar$/);
  });

  test("una cookie inventada no da acceso", async ({ page, context }) => {
    const expires = String(Date.now() + 3_600_000);
    await context.addCookies([
      { name: "panel_staff_session", value: `${expires}.${"a".repeat(64)}`, url: "http://localhost:3100/panel" },
    ]);
    await page.goto("/panel");
    await expect(page).toHaveURL(/\/panel\/entrar$/);
  });

  test("la sesión va en una cookie que el JavaScript de la página no puede leer", async ({ page, context }) => {
    await login(page);
    const cookie = (await context.cookies()).find((c) => c.name === "panel_staff_session");
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("Strict");
    expect(await page.evaluate(() => document.cookie)).not.toContain("panel_staff_session");
  });

  test("tras 5 intentos fallidos se bloquea, aunque luego se acierte", async ({ browser }) => {
    // Un origen distinto por proyecto: el freno vive en el servidor y dura entre pruebas.
    const origin = `203.0.113.${test.info().project.name === "movil" ? 7 : 8}`;
    const context = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": origin } });
    const page = await context.newPage();
    await page.goto("http://localhost:3100/panel/entrar");
    await page.getByText("Acceso de Luis con contraseña maestra", { exact: true }).click();
    // Espera la respuesta de cada envío: React vacía el campo al terminar y borraría el siguiente intento.
    const attempt = async (password: string) => {
      await page.getByLabel("Clave").fill(password);
      const answered = page.waitForResponse((r) => r.request().method() === "POST");
      await page.getByRole("button", { name: "Entrar" }).click();
      await answered;
      await expect(page.getByRole("button", { name: "Entrar" })).toBeEnabled();
    };
    for (let i = 0; i < 5; i++) await attempt(`mala-${i}`);
    await attempt(PANEL_PASSWORD);
    await expect(page.getByText("Demasiados intentos")).toBeVisible();
    await page.goto("http://localhost:3100/panel");
    await expect(page).toHaveURL(/\/panel\/entrar$/);
    await context.close();
  });

  test("si la sesión caduca, las acciones no hacen nada", async ({ page, context }) => {
    await seedBotBooking();
    await login(page);
    const card = await openFirstPending(page);
    await context.clearCookies();
    await card.getByRole("button", { name: "Confirmar cita" }).click();
    await expect(page).toHaveURL(/\/panel\/entrar$/);
    expect(await statuses()).toEqual(["PENDING"]);
  });

  test("el panel no se indexa en buscadores", async ({ page }) => {
    await page.goto("/panel/entrar");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  });
});

test.describe("agenda", () => {
  test("una reserva nueva aparece por confirmar con sus datos", async ({ page }) => {
    await seedBotBooking();
    await login(page);
    await expect(pendingCards(page)).toHaveCount(1);
    const card = await openFirstPending(page);
    await expect(card).toHaveCount(1);
    await expect(card).toContainText("Cliente Prueba");
    await expect(card).toContainText("Corte clásico con Luis");
    await expect(card).toContainText("S/ 30.00");
  });

  test("confirmar cambia el estado sin abrir WhatsApp; enviar WhatsApp lleva al chat", async ({ page, context }) => {
    await seedBotBooking();
    await login(page);
    const card = await openFirstPending(page);
    const link = card.getByRole("link", { name: "Enviar WhatsApp" });
    await expect(link).toHaveAttribute("href", /^https:\/\/wa\.me\/\d+\?text=/);
    expect(decodeURIComponent((await link.getAttribute("href")) ?? "")).toMatch(/^.+text=Hola Cliente Prueba, te escribo de D'luiss Barber Shop por tu cita/);
    let opened = false;
    context.on("page", () => (opened = true));
    await card.getByRole("button", { name: "Confirmar cita" }).click();
    await expect(pendingCards(page)).toHaveCount(0);
    expect(opened).toBe(false);
    expect(await statuses()).toEqual(["CONFIRMED"]);
  });

  test("cancelar pide confirmación, avisa y libera la hora", async ({ page, context }) => {
    const original = await seedBotBooking();
    await login(page);

    const card = await openFirstPending(page);
    page.once("dialog", (dialog) => dialog.dismiss());
    await card.getByRole("button", { name: "Cancelar" }).click();
    expect(await statuses()).toEqual(["PENDING"]);

    page.once("dialog", (dialog) => dialog.accept());
    const message = await whatsappMessage(context, () => card.getByRole("button", { name: "Cancelar" }).click());
    expect(message).toContain("tuvimos que cancelar");
    await expect(pendingCards(page)).toHaveCount(0);
    expect(await statuses()).toEqual(["CANCELLED"]);

    // Esa misma hora vuelve a estar libre para otro cliente.
    await seedBotBooking({ start: original.appointment.slot.start, date: original.date });
    expect((await statuses()).sort()).toEqual(["CANCELLED", "PENDING"]);
  });

  test("una cita atendida permite al dueño anularla con advertencia", async ({ page }) => {
    await seedBotBooking();
    await login(page);
    const pending = await openFirstPending(page);
    await pending.getByRole("button", { name: "Confirmar cita" }).click();
    await expect(pendingCards(page)).toHaveCount(0);

    const day = await withE2eDatabase(async (db) => {
      const { rows } = await db.query(
        "SELECT to_char(starts_at AT TIME ZONE 'America/Lima', 'YYYY-MM-DD') AS day FROM appointments",
      );
      return rows[0].day as string;
    });
    await page.goto(`/panel?dia=${day}`);
    await page.getByRole("button", { name: /Cliente Prueba, Confirmado/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const card = dialog.getByRole("article");
    await card.getByRole("button", { name: "Atendida" }).click();
    await expect(card).toContainText("Atendido");
    await expect(card.getByRole("button", { name: "Cerrar", exact: true })).toHaveCount(1);
    await expect(card.getByRole("button", { name: "Eliminar", exact: true })).toBeVisible();
    await card.getByRole("button", { name: "Eliminar", exact: true }).click();
    const warning = page.getByRole("dialog", { name: "Anular atención" });
    await expect(warning.getByText(/proviene de una cita agendada/)).toBeVisible();
    await warning.getByRole("button", { name: "Cancelar", exact: true }).click();
    expect(await statuses()).toEqual(["COMPLETED"]);
  });

  test("se puede cambiar de día y volver a hoy; una fecha inválida muestra hoy", async ({ page }) => {
    await login(page);
    await expect(page.getByRole("heading", { name: todayTitle() })).toBeVisible();
    await page.getByRole("link", { name: "Día siguiente" }).click();
    await expect(page.getByRole("heading", { name: todayTitle() })).toHaveCount(0);
    await page.getByRole("link", { name: "Hoy", exact: true }).click();
    await expect(page.getByRole("heading", { name: todayTitle() })).toBeVisible();

    await page.goto("/panel?dia=basura");
    await expect(page.getByRole("heading", { name: todayTitle() })).toBeVisible();
  });

  test("las reservas nuevas aparecen solas, sin recargar", async ({ page }) => {
    await page.clock.install();
    await login(page);
    await expect(pendingCards(page)).toHaveCount(0);

    await seedBotBooking();

    await page.clock.fastForward(61_000);
    await expect(pendingCards(page)).toHaveCount(1);
  });

  test("es accesible y cabe en la pantalla", async ({ page }) => {
    await page.goto("/panel/entrar");
    const check = async (where: string) => {
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id);
      expect(serious, where).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), where).toBeLessThanOrEqual(0);
    };
    await check("entrada");
    await seedBotBooking();
    await login(page);
    await check("agenda");
  });
});

test.describe("calendario", () => {
  const section = (page: Page) => page.locator('section[aria-labelledby="agenda-dia"]');
  const events = (page: Page) => section(page).getByRole("button", { name: /^\d{2}:\d{2} .+, / });
  const event = (page: Page, name: string) => section(page).getByRole("button", { name: new RegExp(`^\\d{2}:\\d{2} ${name},`) });
  const noOverflow = async (page: Page) =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  const axe = async (page: Page) => {
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  };

  test("día en 320 px: las citas que se cruzan van lado a lado, la ficha se abre y se filtra por barbero", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 900 });
    const day = await seedDay();
    await login(page);
    await page.goto(`/panel?dia=${day}`);
    await expect(events(page)).toHaveCount(4);
    await expect(event(page, "Cazador de huecos").locator('[title="Luis"]')).toHaveText("L");
    await expect(event(page, "Cliente de Keyler").locator('[title="Keyler"]')).toHaveText("K");

    const risk = (await event(page, "Cliente en riesgo").boundingBox())!;
    const hunter = (await event(page, "Cazador de huecos").boundingBox())!;
    expect(risk.x + risk.width <= hunter.x || hunter.x + hunter.width <= risk.x).toBe(true);
    expect(Math.abs(risk.y - hunter.y)).toBeLessThan(4);
    expect((await event(page, "Cliente largo").boundingBox())!.height).toBeGreaterThan(hunter.height);

    await axe(page);
    await noOverflow(page);
    await event(page, "Cliente en riesgo").click();
    const dialog = page.getByRole("dialog", { name: "Cita de Cliente en riesgo" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("En riesgo");
    await expect(dialog).toContainText(/10:00 – 10:45 \(45 min\)/);
    await axe(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    const guest = section(page).getByRole("button", { name: "Keyler", exact: true });
    await guest.click();
    await expect(guest).toHaveAttribute("aria-pressed", "true");
    await expect(events(page)).toHaveCount(1);
    await section(page).getByRole("button", { name: "Todos" }).click();
    await expect(events(page)).toHaveCount(4);
  });

  test("con un barbero a la vista, la vista día dibuja huecos libres sin pisar sus citas; una en riesgo no ocupa", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1000 });
    const day = await seedDay();
    await login(page);
    await page.goto(`/panel?dia=${day}`);
    await expect(events(page)).toHaveCount(4);
    // Con dos barberos y sin filtro no hay huecos.
    const gaps = section(page).locator("[aria-hidden]", { hasText: /^Libre$/ });
    await expect(gaps).toHaveCount(0);

    await section(page).getByRole("button", { name: "Luis", exact: true }).click();
    await expect(gaps.first()).toBeVisible();
    const boxes = await Promise.all((await gaps.all()).map((g) => g.boundingBox()));
    const confirmed = (await event(page, "Cazador de huecos").boundingBox())!;
    const pending = (await event(page, "Cliente largo").boundingBox())!;
    const risk = (await event(page, "Cliente en riesgo").boundingBox())!;
    const overlaps = (a: { y: number; height: number }, b: { y: number; height: number }) => a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
    for (const g of boxes) {
      expect(overlaps(g!, confirmed)).toBe(false);
      expect(overlaps(g!, pending)).toBe(false);
    }
    // El tramo entre la cita confirmada y la pendiente es libre, y cubre la cola de la cita en riesgo (10:30-10:45).
    const between = boxes.find((g) => Math.abs(g!.y - (confirmed.y + confirmed.height)) < 4);
    expect(between).toBeTruthy();
    expect(overlaps(between!, risk)).toBe(true);
  });

  test("semana en 320 px", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 900 });
    const day = await seedDay();
    await login(page);
    await page.goto(`/panel?vista=semana&dia=${day}`);
    await expect(page.getByRole("link", { name: "Semana", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(events(page)).toHaveCount(4);
    await expect(event(page, "Cliente de Keyler").locator('[title="Keyler"]')).toBeVisible();
    await noOverflow(page);
    await axe(page);
  });

  test("mes: tres píldoras y +1 más lleva a la vista día", async ({ page }) => {
    const day = await seedDay();
    await login(page);
    await page.goto(`/panel?vista=mes&dia=${day}`);
    await expect(events(page)).toHaveCount(3);
    await axe(page);
    await section(page).getByRole("link", { name: "+1 más" }).click();
    await expect(page).toHaveURL(new RegExp(`vista=dia&dia=${day}`));
    await expect(page.getByRole("link", { name: "Día", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(events(page)).toHaveCount(4);
  });

  test("escritorio: la ficha ocupa la columna derecha sin tapar el calendario, confirma y ofrece WhatsApp; cumple axe", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const day = await seedDay();
    await login(page);
    await page.goto(`/panel?dia=${day}`);
    await expect(events(page)).toHaveCount(4);
    await axe(page);

    await event(page, "Cliente largo").click();
    const dialog = page.getByRole("dialog", { name: "Cita de Cliente largo" });
    await expect(dialog).toBeVisible();
    const [box, cal] = [(await dialog.boundingBox())!, (await section(page).boundingBox())!];
    // No modal: va en la columna derecha, al lado del calendario, y dentro de la pantalla.
    expect(box.x).toBeGreaterThanOrEqual(cal.x + cal.width - 1);
    expect(box.x + box.width).toBeLessThanOrEqual(1280);
    expect(box.y).toBeGreaterThanOrEqual(0);
    // Sigue pudiéndose tocar otra cita del calendario: la ficha cambia de cita.
    await event(page, "Cazador de huecos").click();
    await expect(page.getByRole("dialog", { name: "Cita de Cazador de huecos" })).toBeVisible();
    await event(page, "Cliente largo").click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Enviar WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/51900000103\?text=/);
    await axe(page);

    await dialog.getByRole("button", { name: "Confirmar cita" }).click();
    await expect(dialog).toContainText("Confirmado");
    await expect(dialog.getByRole("button", { name: "Confirmar cita" })).toHaveCount(0);
  });

  test("320 px: la columna lateral va debajo del calendario y la ficha es una hoja inferior", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    const day = await seedDay();
    await login(page);
    await page.goto(`/panel?dia=${day}`);
    await expect(events(page)).toHaveCount(4);
    const [cal, side] = [(await section(page).boundingBox())!, (await pendingList(page).boundingBox())!];
    expect(side.y).toBeGreaterThanOrEqual(cal.y + cal.height - 1);
    await noOverflow(page);
    await axe(page);

    await event(page, "Cliente largo").click();
    const dialog = page.getByRole("dialog", { name: "Cita de Cliente largo" });
    await expect(dialog).toBeVisible();
    const box = (await dialog.boundingBox())!;
    expect(Math.abs(box.y + box.height - 700)).toBeLessThanOrEqual(2);
    expect(box.width).toBeGreaterThanOrEqual(318);
    await noOverflow(page);
    await axe(page);
  });

  test("320×640: el cascarón y la agenda no desbordan, el menú se alcanza y axe no ve fallos serios", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const day = await seedDay();
    await login(page);
    await page.goto(`/panel?dia=${day}`);
    await expect(events(page)).toHaveCount(4);
    const nav = page.getByRole("navigation", { name: "Secciones del panel" });
    await expect(nav.getByRole("link", { name: "Agenda" })).toHaveAttribute("aria-current", "page");
    await nav.getByRole("button", { name: "Cerrar sesión" }).scrollIntoViewIfNeeded();
    await expect(nav.getByRole("button", { name: "Cerrar sesión" })).toBeInViewport({ ratio: 1 });
    await noOverflow(page);
    await axe(page);
  });

  test("canceladas y vencidas van aparte, debajo de la grilla", async ({ page }) => {
    const day = await seedDay();
    await withE2eDatabase((db) => db.query("UPDATE appointments SET status = 'EXPIRED' WHERE customer_name = 'Cliente en riesgo'"));
    await login(page);
    await page.goto(`/panel?dia=${day}`);
    await expect(section(page).getByRole("heading", { name: "Canceladas y vencidas" })).toBeVisible();
    await expect(section(page).locator("div.relative button")).toHaveCount(3);
    // Plegadas: se abren con su encabezado.
    await expect(event(page, "Cliente en riesgo")).toBeHidden();
    await section(page).getByRole("heading", { name: "Canceladas y vencidas" }).click();
    await event(page, "Cliente en riesgo").click();
    await expect(page.getByRole("dialog")).toContainText("Vencido");
  });
});

test.describe("avisos push", () => {
  /** El navegador de pruebas no tiene servicio de push: se simula su suscripción, con claves reales. */
  async function fakePushService(page: Page) {
    await page.addInitScript(() => {
      const w = window as unknown as { fakeSub: PushSubscription | null };
      w.fakeSub = null;
      const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      PushManager.prototype.subscribe = async function () {
        const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
        const json = {
          endpoint: "https://push.e2e.invalid/dispositivo",
          expirationTime: null,
          keys: {
            p256dh: b64(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
            auth: b64(crypto.getRandomValues(new Uint8Array(16))),
          },
        };
        w.fakeSub = {
          endpoint: json.endpoint,
          toJSON: () => json,
          unsubscribe: async () => ((w.fakeSub = null), true),
        } as unknown as PushSubscription;
        return w.fakeSub;
      };
      PushManager.prototype.getSubscription = async () => w.fakeSub;
    });
  }

  const devices = () =>
    withE2eDatabase(async (db) => (await db.query("SELECT endpoint FROM push_subscriptions")).rows.map((r) => r.endpoint));

  test.beforeEach(() => withE2eDatabase((db) => db.query("TRUNCATE push_subscriptions")));

  test("se activan, se prueban y se desactivan en este dispositivo", async ({ page, context }) => {
    await context.grantPermissions(["notifications"]);
    await fakePushService(page);
    await login(page);
    const box = page.getByRole("region", { name: "Avisos en este dispositivo" });

    await box.getByRole("button", { name: "Activar avisos" }).click();
    await expect(box).toContainText("Avisos activados en este dispositivo");
    expect(await devices()).toEqual(["https://push.e2e.invalid/dispositivo"]);

    // El servicio de push no existe: el aviso no llega y el panel lo dice.
    await box.getByRole("button", { name: "Enviar prueba" }).click();
    await expect(box.getByRole("alert")).toContainText("No llegó a ningún dispositivo");
    expect(await devices()).toHaveLength(1);

    await box.getByRole("button", { name: "Desactivar" }).click();
    await expect(box.getByRole("button", { name: "Activar avisos" })).toBeVisible();
    expect(await devices()).toEqual([]);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });

  test("la reserva se registra aunque el aviso no pueda entregarse", async () => {
    await withE2eDatabase((db) =>
      db.query("INSERT INTO push_subscriptions (endpoint, p256dh, auth) VALUES ($1, $2, $3)", [
        "https://push.e2e.invalid/roto",
        "B".repeat(87),
        "a".repeat(22),
      ]),
    );
    const { push } = await seedBotBooking();
    expect(push.failed).toBe(1);
    expect(await statuses()).toEqual(["PENDING"]);
  });

  test("al llegar un aviso, la agenda abierta muestra la reserva sin esperar", async ({ page, context }) => {
    await context.grantPermissions(["notifications"]);
    const cdp = await context.newCDPSession(page);
    const registrationId = new Promise<string>((resolve) =>
      cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
        const panel = registrations.find((r) => r.scopeURL.endsWith("/panel") && !r.isDeleted);
        if (panel) resolve(panel.registrationId);
      }),
    );
    await cdp.send("ServiceWorker.enable");
    await login(page);
    await expect(page.getByRole("region", { name: "Avisos en este dispositivo" })).toContainText("Activar avisos");
    await page.evaluate(() => navigator.serviceWorker.ready);

    // Entra otra reserva por el caso de uso que ejecuta el asistente de WhatsApp.
    await seedBotBooking();
    await expect(page.getByText("Cliente Prueba")).toHaveCount(0);

    const origin = new URL(page.url()).origin;
    const data = JSON.stringify({ title: "Nueva reserva", body: "Cliente Prueba", url: "/panel" });
    await cdp.send("ServiceWorker.deliverPushMessage", { origin, registrationId: await registrationId, data });
    // Mucho antes del minuto del refresco automático.
    await expect(pendingCards(page)).toHaveCount(1, { timeout: 10_000 });
  });

  test("con los avisos bloqueados explica cómo permitirlos", async ({ page, context }) => {
    await context.clearPermissions();
    await page.addInitScript(() => Object.defineProperty(Notification, "permission", { get: () => "denied" }));
    await login(page);
    await expect(page.getByRole("region", { name: "Avisos en este dispositivo" })).toContainText("Bloqueaste los avisos");
  });
});

test.describe("chats", () => {
  const ANA = "51900000001";
  const OTRO = "51900000002";
  const ANA_CITA = "40000000-0000-4000-8000-0000000000a1";

  test.beforeEach(() =>
    withE2eDatabase(async (db) => {
      await db.query("DELETE FROM assistant_messages WHERE phone IN ($1, $2)", [ANA, OTRO]);
      await db.query("INSERT INTO customers (id, name, phone) VALUES ('30000000-0000-4000-8000-0000000000a1', 'Ana de Prueba', $1)", [ANA]);
      const ago = (min: number) => new Date(Date.now() - min * 60_000);
      const add = (phone: string, role: string, content: string, min: number) =>
        db.query("INSERT INTO assistant_messages (phone, role, content, created_at) VALUES ($1, $2, $3, $4)", [phone, role, content, ago(min)]);
      await add(ANA, "user", "Quiero un corte mañana", 30);
      await add(ANA, "assistant", "Claro, te muestro los horarios", 29);
      await add(OTRO, "user", "Hola, precios?", 10);
      // Una cita de Ana dentro de 2 días a las 15:00 de Lima: da la insignia, el chip y el atajo "Te esperamos 15:00".
      const day = new Date(Date.now() + 2 * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Lima" });
      const start = new Date(`${day}T15:00:00-05:00`);
      await db.query("DELETE FROM appointments WHERE id = $1", [ANA_CITA]);
      await db.query(
        "INSERT INTO appointments (id, barber_id, customer_id, customer_name, starts_at, ends_at, status) VALUES ($1, '10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-0000000000a1', 'Ana de Prueba', $2, $3, 'CONFIRMED')",
        [ANA_CITA, start, new Date(start.getTime() + 30 * 60_000)],
      );
      await db.query(
        "INSERT INTO appointment_services (appointment_id, position, service_id, name, duration_minutes, price_cents) VALUES ($1, 0, '20000000-0000-4000-8000-000000000001', 'Corte clásico', 30, 3000)",
        [ANA_CITA],
      );
    }),
  );
  test.afterEach(() =>
    withE2eDatabase(async (db) => {
      await db.query("DELETE FROM appointments WHERE id = $1", [ANA_CITA]);
      await db.query("DELETE FROM assistant_messages WHERE phone IN ($1, $2)", [ANA, OTRO]);
      await db.query("DELETE FROM assistant_pauses WHERE phone IN ($1, $2)", [ANA, OTRO]);
    }),
  );

  const accessible = async (page: Page, where: string) => {
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id), where).toEqual([]);
  };

  test("escritorio: lista, hilo de solo lectura, navegación y accesibilidad", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await login(page);
    await page.goto("/panel/chats");
    await expect(page.getByRole("link", { name: "Chats" })).toHaveAttribute("aria-current", "page");
    const list = page.getByRole("navigation", { name: "Conversaciones" });
    await expect(list.getByRole("link", { name: /Ana de Prueba/ })).toBeVisible();
    await expect(list.getByRole("link", { name: `+${OTRO}` })).toBeVisible();
    await list.getByRole("link", { name: /Ana de Prueba/ }).click();
    const thread = page.getByRole("region", { name: "Conversación" });
    await expect(thread.getByText("Quiero un corte mañana")).toBeVisible();
    await expect(thread.getByText("Claro, te muestro los horarios")).toBeVisible();
    // Antes decía "Solo lectura · Bot automático"; ahora la insignia de la cabecera dice si el asistente está activo (en e2e, sin IA).
    await expect(page.getByText("Asistente apagado")).toBeVisible();
    await expect(thread.getByRole("link", { name: "Escribirle por WhatsApp" })).toHaveAttribute("href", `https://wa.me/${ANA}`);
    await expect(thread.getByText(/Corte clásico/).first()).toBeVisible();
    await expect(list.getByRole("link", { name: /Ana de Prueba/ })).toContainText("Confirmado");
    await expect(thread.getByRole("link", { name: "Te esperamos 15:00" })).toHaveAttribute("href", `https://wa.me/${ANA}?text=${encodeURIComponent("Te esperamos a las 15:00.")}`);
    await expect(thread.getByRole("link", { name: "Reprogramar cita" })).toHaveAttribute("href", /^https:\/\/wa\.me\/51900000001\?text=.+/);
    await expect(thread.getByRole("link", { name: "Reprogramar cita" })).toHaveAttribute("target", "_blank");
    await expect(list.getByRole("link", { name: /Ana de Prueba/ })).toHaveAttribute("aria-current", "true");
    await accessible(page, "chats escritorio");
  });

  test("Atender yo pausa el asistente y Reactivar bot lo quita", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await login(page);
    await page.goto(`/panel/chats?c=${ANA}`);
    const thread = page.getByRole("region", { name: "Conversación" });
    await thread.getByRole("button", { name: "Atender yo" }).click();
    await expect(thread.getByRole("status")).toContainText(/Bot pausado · pausa manual hasta \d{2}:\d{2}/);
    await expect(thread.getByRole("button", { name: "Atender yo" })).toHaveCount(0);
    await accessible(page, "chat en pausa");
    await thread.getByRole("button", { name: "Reactivar bot" }).click();
    await expect(thread.getByRole("button", { name: "Atender yo" })).toBeVisible();
    await expect(thread.getByRole("status")).not.toContainText("Bot pausado");
  });

  test("buscador y filtro Por responder", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await login(page);
    await page.goto("/panel/chats");
    const list = page.getByRole("navigation", { name: "Conversaciones" });
    await list.getByRole("searchbox", { name: "Buscar cliente o número" }).fill("ana");
    await expect(list.getByRole("link", { name: /Ana de Prueba/ })).toBeVisible();
    await expect(list.getByRole("link", { name: `+${OTRO}` })).toHaveCount(0);
    await list.getByRole("searchbox").fill("0002");
    await expect(list.getByRole("link", { name: `+${OTRO}` })).toBeVisible();
    await list.getByRole("searchbox").fill("");
    // Ana ya tiene respuesta del asistente; el otro cliente espera.
    await page.getByRole("button", { name: "Por responder" }).click();
    await expect(page.getByRole("button", { name: "Por responder" })).toHaveAttribute("aria-pressed", "true");
    await expect(list.getByRole("link", { name: /Ana de Prueba/ })).toHaveCount(0);
    await expect(list.getByRole("link", { name: `+${OTRO}` })).toBeVisible();
  });

  test("320 px: la lista o el hilo, sin desbordar", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await login(page);
    const noOverflow = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await page.goto("/panel/chats");
    await expect(page.getByRole("navigation", { name: "Conversaciones" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Conversación" })).toBeHidden();
    await noOverflow();
    await accessible(page, "lista 320");
    await page.goto(`/panel/chats?c=${ANA}`);
    await expect(page.getByRole("navigation", { name: "Conversaciones" })).toBeHidden();
    await expect(page.getByRole("link", { name: "‹ Todos los chats" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Conversación" }).getByText("Claro, te muestro los horarios")).toBeVisible();
    await noOverflow();
    await accessible(page, "hilo 320");
  });

  test("el foco se ve en la lista", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await login(page);
    await page.goto("/panel/chats");
    const search = page.getByRole("searchbox", { name: "Buscar cliente o número" });
    await expect(search).toBeVisible();
    // Comienza en el último filtro, una posición estable del orden de tabulación.
    await page.getByRole("button", { name: "Por responder" }).focus();
    await page.keyboard.press("Tab");
    await expect(search).toBeFocused();
    const outline = await search.evaluate((element) => {
      const s = getComputedStyle(element);
      return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
    });
    expect(outline.style).not.toBe("none");
    expect(outline.width).toBeGreaterThan(0);
  });
});

test.describe("reserva manual en el panel (/panel/reservar)", () => {
  test("exige sesión, se abre desde + Agendar cita manual, crea la cita confirmada y es accesible sin desborde", async ({ page }) => {
    await page.goto("/panel/reservar");
    await expect(page).toHaveURL(/\/panel\/entrar$/);

    await login(page);
    const bookingLink = page.getByRole("navigation", { name: "Secciones del panel" }).getByRole("link", { name: "Reservar", exact: true });
    await expect(bookingLink).toHaveCount(0);
    await page.getByRole("link", { name: "Agenda", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Estaciones de hoy" })).toBeVisible();
    await page.getByRole("link", { name: "Agendar cita manual" }).click();
    await expect(page).toHaveURL(/\/panel\/reservar/);
    await expect(page.getByRole("heading", { name: "Reservar", level: 1 })).toBeVisible();

    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

    const fade = page.getByRole("button", { name: /^Fade / });
    await expect(fade).toHaveAttribute("aria-pressed", "false");
    await fade.click();
    await page.getByRole("group", { name: "Elegir profesional" }).getByRole("button", { name: /Keyler/ }).click();
    const futureDay = page.getByRole("list", { name: "Elegir día" }).locator("button:not(:disabled)").nth(2);
    await futureDay.click();
    await expect(futureDay).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("Verificando agenda…")).toBeHidden();
    await page.getByRole("button", { name: "11:00", exact: true }).click();
    await page.getByRole("textbox", { name: "Nombre del cliente", exact: true }).fill("Cliente Manual");
    await page.getByLabel("Celular (opcional)").fill("912 345 678");
    await page.getByRole("button", { name: "Guardar cita confirmada" }).click();
    await expect(page.getByText("Cita confirmada")).toBeVisible();
    const booked = await withE2eDatabase(async (db) => (await db.query(`
      SELECT a.status, b.name AS barber, c.phone,
             to_char(a.starts_at AT TIME ZONE 'America/Lima', 'HH24:MI') AS time,
             EXISTS (SELECT 1 FROM appointment_services s WHERE s.appointment_id = a.id AND s.name = 'Fade') AS fade
      FROM appointments a JOIN barbers b ON a.barber_id = b.id JOIN customers c ON a.customer_id = c.id
    `)).rows);
    expect(booked).toEqual([{ status: "CONFIRMED", barber: "Keyler", phone: "51912345678", time: "11:00", fade: true }]);

    await page.getByRole("link", { name: "Ver en la agenda" }).click();
    await expect(page.getByRole("heading", { name: "Agenda", level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: /Cliente Manual/ })).toBeVisible();
  });
});
