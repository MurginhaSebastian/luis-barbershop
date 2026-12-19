import { expect, type Page } from "@playwright/test";
import { E2E_WHATSAPP, PANEL_PASSWORD, e2eDatabaseUrl, e2eWhatsAppEnv } from "./database";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "../src/infrastructure/db/schema";
import { DrizzleAppointmentRepository } from "../src/infrastructure/db/repositories/appointment-repository";
import { DrizzleBarberRepository, DrizzleProductRepository, DrizzleServiceRepository } from "../src/infrastructure/db/repositories/catalog-repositories";
import { DrizzleCustomerRepository } from "../src/infrastructure/db/repositories/customer-repository";
import { DrizzleScheduleRepository } from "../src/infrastructure/db/repositories/schedule-repository";
import { DrizzleConfirmationRepository } from "../src/infrastructure/db/repositories/confirmation-repository";
import { DrizzleSiteSettingsRepository } from "../src/infrastructure/db/repositories/site-settings-repository";
import { DrizzlePushSubscriptionRepository } from "../src/infrastructure/db/repositories/push-subscription-repository";
import { CreateAppointmentUseCase } from "../src/application/use-cases/booking/create-appointment";
import { GetAvailableSlotsUseCase } from "../src/application/use-cases/booking/get-available-slots";
import { BookingConfirmationUseCase } from "../src/application/use-cases/booking/booking-confirmation";
import { ManagePushUseCase } from "../src/application/use-cases/push/manage-push";
import { readWhatsAppConfig, WhatsAppCloudSender } from "../src/infrastructure/whatsapp/whatsapp-cloud";
import { shopDateOf, addDays, shopWeekday } from "../src/core/scheduling/availability";
import { shopTime } from "../src/application/shop-time";

let counter = 0;
/** Celular ficticio distinto en cada llamada, para no chocar con el límite de citas. */
export const newPhone = () => `9${String(10_000_000 + counter++)}`;

export async function loginOwner(page: Page, options: { agenda?: boolean } = {}) {
  if (!(await page.context().cookies()).some((cookie) => cookie.name === "panel_staff_session")) {
    await page.goto("/panel/entrar");
    await page.getByText("Acceso de Luis con contraseña maestra", { exact: true }).click();
    await page.getByLabel("Clave").fill(PANEL_PASSWORD);
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page).toHaveURL(/\/panel$/);
  }
  if (options.agenda !== false) await page.goto("/panel?vista=dia");
}

/** Reserva de fixture por el mismo caso de uso de WhatsApp, sin navegador ni proveedor externo. */
export async function seedBotBooking(options: { name?: string; phone?: string; barber?: string; date?: string; start?: Date } = {}) {
  const db = drizzle(e2eDatabaseUrl(), { schema });
  const deps = {
    appointments: new DrizzleAppointmentRepository(db), barbers: new DrizzleBarberRepository(db),
    customers: new DrizzleCustomerRepository(db), services: new DrizzleServiceRepository(db),
    products: new DrizzleProductRepository(db), schedule: new DrizzleScheduleRepository(db), now: () => new Date(),
  };
  try {
    const barber = (await deps.barbers.findAllActive()).find((b) => b.name === (options.barber ?? "Luis"));
    if (!barber) throw new Error("Profesional de pruebas no encontrado");
    const serviceIds = ["20000000-0000-4000-8000-000000000001"];
    const today = shopDateOf(new Date());
    let date = options.date ?? addDays(today, 4);
    if (shopWeekday(date) === 0 && !options.date) date = addDays(date, 1);
    const slots = await new GetAvailableSlotsUseCase(deps).execute({ barberId: barber.id, serviceIds, date });
    const start = options.start ?? slots[0]?.start;
    if (!start) throw new Error("No hay hora disponible para el fixture");
    const phone = options.phone ?? newPhone();
    const result = await new CreateAppointmentUseCase(deps).execute({
      source: "WHATSAPP", barberId: barber.id, serviceIds, start, customer: { name: options.name ?? "Cliente Prueba", phone },
    });
    const confirmation = new BookingConfirmationUseCase({
      ...deps, confirmations: new DrizzleConfirmationRepository(db), siteSettings: new DrizzleSiteSettingsRepository(db),
      confirmationNumber: E2E_WHATSAPP.displayNumber, randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
      messaging: new WhatsAppCloudSender(readWhatsAppConfig(e2eWhatsAppEnv())!),
    });
    const code = (await confirmation.issue(result.appointment))?.code;
    await confirmation.notifyReleased(result.displaced);
    const push = await new ManagePushUseCase({
      ...deps, pushSubscriptions: new DrizzlePushSubscriptionRepository(db),
      pushSender: { send: async () => { throw new Error("Transporte push simulado"); } },
    }).notifyNewBooking(result.appointment);
    return { appointment: result.appointment, code, phone: phone.startsWith("51") ? phone : "51" + phone, date: shopDateOf(start), hour: shopTime(start), push };
  } finally {
    await db.$client.end();
  }
}

export async function chooseServices(page: Page, names: RegExp[]) {
  await page.goto("/panel/reservar");
  await expect(page.getByRole("heading", { name: "Servicio", exact: true })).toBeVisible();
  const group = page.locator("section").filter({ has: page.getByRole("heading", { name: "Servicio", exact: true }) });
  for (const name of names) {
    const button = group.getByRole("button", { name }).first();
    if (await button.getAttribute("aria-pressed") !== "true") await button.click();
  }
  for (const button of await group.locator("ul li button").all()) {
    const label = await button.innerText();
    if (await button.getAttribute("aria-pressed") === "true" && !names.some((name) => name.test(label))) await button.click();
  }
  await expect(page.getByText("Verificando agenda…")).toBeHidden();
}

export async function chooseBarber(page: Page, name: string | RegExp) {
  await page.getByRole("group", { name: "Elegir profesional" }).getByRole("button", { name }).first().click();
  await expect(page.getByText("Verificando agenda…")).toBeHidden();
}

/** Un día con margen (no el primero, que podría estar casi agotado por la antelación mínima). */
export async function chooseDay(page: Page, index = 3) {
  const day = page.getByRole("list", { name: "Elegir día" }).locator("button:not(:disabled)").nth(index);
  await day.click();
  await expect(day).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Verificando agenda…")).toBeHidden();
}

export async function chooseFirstHour(page: Page) {
  const hour = page.getByRole("button", { name: /^\d{2}:\d{2}$/ }).first();
  const label = await hour.innerText();
  await hour.click();
  await expect(page.getByLabel("Nombre del cliente")).toBeVisible();
  return label;
}

export async function fillData(page: Page, phone = newPhone()) {
  await page.getByLabel("Nombre del cliente").fill("Cliente Prueba");
  await page.getByLabel(/Celular/).fill(phone);
}

export async function bookUntilData(page: Page, barber: string | RegExp = "Luis") {
  await loginOwner(page, { agenda: false });
  await chooseServices(page, [/Corte clásico/]);
  await chooseBarber(page, barber);
  await chooseDay(page);
  return chooseFirstHour(page);
}

export const pendingList = (page: Page) => page.getByRole("complementary", { name: /Pendientes/ });
export const pendingCards = (page: Page) => pendingList(page).getByRole("button", { name: /^Ver la cita de/ });

/** Abre la primera cita de la columna "Pendientes / En riesgo" y devuelve la tarjeta de su ficha. */
export async function openFirstPending(page: Page) {
  await pendingCards(page).first().click();
  return page.getByRole("dialog", { name: /^Cita de/ }).getByRole("article");
}
