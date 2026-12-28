import { DrizzleOwnerServiceRepository } from "./owner-service-repository";
import { DrizzleOwnerAppointmentRepository } from "./owner-appointment-repository";
import { ownerAppointmentSnapshot } from "@/application/use-cases/assistant/owner-appointment";
import { readFileSync } from "node:fs";
import { DrizzleConversationStateRepository } from "./conversation-state-repository";
import { CONSULTATION_CUT_ID } from "@/core/entities/catalog";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { BotToolExecutor } from "@/application/use-cases/assistant/bot-tool-executor";
import { BookingConfirmationUseCase } from "@/application/use-cases/booking/booking-confirmation";
import { ConfirmationCycleUseCase } from "@/application/use-cases/booking/confirmation-cycle";
import { BookGroupUseCase } from "@/application/use-cases/booking/book-group";
import { CreateAppointmentUseCase } from "@/application/use-cases/booking/create-appointment";
import { ManageCatalogUseCase } from "@/application/use-cases/admin/manage-catalog";
import { ManageScheduleUseCase } from "@/application/use-cases/admin/manage-schedule";
import { ManageSiteUseCase } from "@/application/use-cases/admin/manage-site";
import { DEFAULT_SITE_SETTINGS } from "@/core/entities/site";
import { InvalidSettingsError } from "@/core/errors/domain-errors";
import { DrizzleSiteSettingsRepository } from "./site-settings-repository";
import { DrizzlePushSubscriptionRepository } from "./push-subscription-repository";
import { DrizzleConfirmationRepository } from "./confirmation-repository";
import { DrizzleProcessedMessageRepository } from "./processed-message-repository";
import { DrizzleAssistantPauseRepository } from "./assistant-pause-repository";
import { DrizzleConversationRepository } from "./conversation-repository";
import { DrizzleServiceRepository as ServiceRepo } from "./catalog-repositories";
import { ChangeAppointmentStatusUseCase } from "@/application/use-cases/agenda/change-appointment-status";
import { GetAgendaUseCase } from "@/application/use-cases/agenda/get-agenda";
import { GetAvailableSlotsUseCase } from "@/application/use-cases/booking/get-available-slots";
import { Appointment, AppointmentStatus } from "@/core/entities/appointment";
import { TimeSlot } from "@/core/entities/time-slot";
import { SlotUnavailableError, TooManyActiveAppointmentsError } from "@/core/errors/domain-errors";
import type { Db } from "../client";
import * as schema from "../schema";
import { waitingQueue } from "../queue-schema";
import { projectQueueSlot } from "./queue-projection";
import { DrizzleAbsenceRepository } from "./absence-repository";
import { DrizzleAppointmentRepository } from "./appointment-repository";
import { DrizzleBarberRepository, DrizzleProductRepository, DrizzleServiceRepository } from "./catalog-repositories";
import { DrizzleCustomerRepository } from "./customer-repository";
import { DrizzleScheduleRepository } from "./schedule-repository";
import { DrizzleStaffRepository } from "./staff-repository";
import { DrizzleQueueRepository } from "./queue-repository";
import { DrizzleStationRepository } from "./station-repository";
import { consumePinAttempt } from "@/infrastructure/auth/pin-rate-limit";
import { createSessionToken, resolveStaffSession } from "@/infrastructure/auth/session";
import { hashStaffPin, verifyStaffPin } from "@/infrastructure/auth/staff-pin";
import { AuthenticateStaffUseCase } from "@/application/use-cases/staff/authenticate-staff";
import { GetStaffDayUseCase } from "@/application/use-cases/agenda/get-staff-day";

// Necesita el Postgres local (`npm run db:up`); sin DATABASE_URL se salta.
try {
  process.loadEnvFile();
} catch {}
const TEST_DB = "barbershop_test";
const baseUrl = process.env.DATABASE_URL;
if (baseUrl && !["localhost", "127.0.0.1", "[::1]"].includes(new URL(baseUrl).hostname)) throw new Error("Las pruebas de integración requieren PostgreSQL local.");

// Datos ficticios. Lunes 2026-11-02, Lima 10:00–12:00 = 15:00–17:00 UTC.
const NOW = new Date("2026-11-01T12:00:00Z");
const DATE = "2026-11-02";
const utc = (hhmm: string) => new Date(`${DATE}T${hhmm}:00Z`);
const BARBER = "00000000-0000-4000-8000-000000000001";
const OTHER_BARBER = "00000000-0000-4000-8000-000000000002";
const CORTE = "00000000-0000-4000-8000-000000000011";
const CERA = "00000000-0000-4000-8000-000000000021";

describe.skipIf(!baseUrl)("repositorios Drizzle (Postgres)", () => {
  let db: Db;
  let deps: ConstructorParameters<typeof CreateAppointmentUseCase>[0] & { appointments: DrizzleAppointmentRepository; services: DrizzleServiceRepository; products: DrizzleProductRepository };

  beforeAll(async () => {
    const admin = new Client({ connectionString: baseUrl });
    await admin.connect();
    const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [TEST_DB]);
    if (!rowCount) await admin.query(`CREATE DATABASE ${TEST_DB}`);
    await admin.end();

    const url = new URL(baseUrl!);
    url.pathname = `/${TEST_DB}`;
    db = drizzle(url.toString(), { schema });
    await migrate(db, { migrationsFolder: "src/infrastructure/db/migrations" });

    deps = {
      barbers: new DrizzleBarberRepository(db),
      services: new DrizzleServiceRepository(db),
      products: new DrizzleProductRepository(db),
      customers: new DrizzleCustomerRepository(db),
      schedule: new DrizzleScheduleRepository(db),
      appointments: new DrizzleAppointmentRepository(db),
      now: () => NOW,
    };
  });

  afterAll(async () => {
    await db?.$client.end();
  });

  beforeEach(async () => {
    await db.transaction(async tx => {
      await tx.execute(sql`ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_append_only`);
      await tx.execute(sql`TRUNCATE barbers, services, products, customers, business_hours, schedule_blocks, appointments, site_settings, push_subscriptions, booking_confirmations, processed_messages, assistant_messages, assistant_pauses, conversation_state, panel_pin_attempts CASCADE`);
      await tx.execute(sql`ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_append_only`);
    });
    await db.insert(schema.barbers).values({ id: BARBER, name: "Barbero A" });
    await db.insert(schema.services).values({ id: CORTE, name: "Corte", durationMinutes: 30, priceCents: 3000 });
    await db.insert(schema.products).values({ id: CERA, name: "Cera", priceCents: 2500 });
    await db.insert(schema.businessHours).values({ weekday: 1, openMinute: 600, closeMinute: 720 });
  });

  const book = async (start: Date, phone = "900000001") =>
    (
      await new CreateAppointmentUseCase(deps).execute({
        barberId: BARBER,
        serviceIds: [CORTE],
        products: [{ productId: CERA, quantity: 2 }],
        customer: { name: "Cliente Prueba", phone },
        start,
      })
    ).appointment;

  test("Modo Dueño valida el catálogo, registra auditoría y rechaza una propuesta obsoleta", async () => {
    const actor = { staffId: OTHER_BARBER, role: "OWNER", tokenVersion: 1 } as const;
    await db.insert(schema.barbers).values({ id: OTHER_BARBER, name: "Owner", isOwner: true });
    const repo = new DrizzleOwnerServiceRepository(db);
    const [before] = await deps.services.findByIds([CORTE]);
    const after = { ...before, durationMinutes: 15, priceCents: 3500 };
    await expect(repo.change(actor, { before, after: { ...after, priceCents: 0 } }, NOW, true)).rejects.toThrow(/precio/);
    expect(await repo.change(actor, { before, after }, NOW, true)).toBe(true);
    expect((await deps.services.findByIds([CORTE]))[0].durationMinutes).toBe(30);
    expect(await repo.change(actor, { before, after }, NOW)).toBe(true);
    expect(await repo.change(actor, { before, after }, NOW)).toBe(false);
    expect(await db.select().from(schema.ownerServiceAudits)).toMatchObject([{ actorId: actor.staffId, before: { durationMinutes: 30 }, after: { durationMinutes: 15, priceCents: 3500 } }]);
    const newService = { id: "20000000-0000-4000-8000-000000000099", name: "Corte escolar", area: "barberia" as const, durationMinutes: 45, priceCents: 2000, active: true };
    expect(await repo.change(actor, { before: null, after: newService }, NOW)).toBe(true);
    const [created] = await deps.services.findByIds([newService.id]);
    expect(created).toMatchObject(newService);
    expect(await repo.change(actor, { before: created, after: { ...created, active: false } }, NOW)).toBe(true);
    expect((await deps.services.findAllActive()).some((service) => service.id === newService.id)).toBe(false);
    await expect(repo.change(actor, { before: null, after: { ...newService, id: "20000000-0000-4000-8000-000000000098" } }, NOW, true)).rejects.toThrow(/mismo nombre|ese nombre/);
  });

  test("Modo Dueño reprograma y cancela citas solo tras su confirmación", async () => {
    const actor = { staffId: OTHER_BARBER, role: "OWNER", tokenVersion: 1 } as const;
    await db.insert(schema.barbers).values({ id: OTHER_BARBER, name: "Owner", isOwner: true });
    const appointment = await book(utc("15:00"));
    const repo = new DrizzleOwnerAppointmentRepository(db);
    const change = { start: utc("16:00").toISOString() };
    expect(await repo.change(actor, [ownerAppointmentSnapshot(appointment)], change, NOW, true)).toBe(true);
    expect((await deps.appointments.findById(appointment.id))?.slot.start).toEqual(utc("15:00"));
    expect(await repo.change(actor, [ownerAppointmentSnapshot(appointment)], change, NOW)).toBe(true);
    const moved = (await deps.appointments.findById(appointment.id))!;
    expect(moved.slot.start).toEqual(utc("16:00"));
    expect(await repo.change(actor, [ownerAppointmentSnapshot(moved)], { start: null, reason: "Prueba" }, NOW)).toBe(true);
    expect((await db.select().from(schema.appointments).where(eq(schema.appointments.id, appointment.id)))[0]).toMatchObject({ status: "CANCELLED", voidedByStaffId: actor.staffId, voidedReason: "Prueba" });
  });

  test("OWNER opera otras sillas y STAFF reporta errores con auditoria", async () => {
    const owner = { staffId: OTHER_BARBER, role: "OWNER", tokenVersion: 1 } as const;
    const staff = { staffId: BARBER, role: "STAFF", tokenVersion: 1 } as const;
    await db.insert(schema.barbers).values({ id: OTHER_BARBER, name: "Owner", isOwner: true });
    await deps.schedule.saveBusinessHours(1, [{ openMinute: 600, closeMinute: 780 }]);
    const station = new DrizzleStationRepository(db);
    const queue = new DrizzleQueueRepository(db);
    const now = utc("15:00");
    const walk = { action: "walk-in", staffId: BARBER } as const;
    expect(await station.operate(staff, { ...walk, staffId: OTHER_BARBER }, () => now)).toBe("forbidden");
    expect(await station.operate(owner, walk, () => now)).toBe("ok");
    const [current] = await db.select().from(schema.appointments);
    expect(current).toMatchObject({ isServicePendingDefinition: true, endsAt: utc("15:45") });
    const command = { staffId: BARBER, appointmentId: current.id } as const;
    expect(await station.operate(staff, { ...command, action: "void" }, () => now)).toBe("forbidden");
    expect(await station.operate(staff, { ...command, action: "report-error", reason: "Duplicado" }, () => now)).toBe("ok");
    expect((await station.ownerAlerts([current.id])).get(current.id)).toMatchObject({ errorReportReason: "Duplicado", ownerAlertAt: now });
    await new DrizzleStaffRepository(db).saveProfile(owner, { id: BARBER, name: "Barbero A", area: "BARBERIA", isActive: true,
      allowStaffVoidActiveCut: true, allowStaffDeleteWaiting: false });
    expect(await station.operate(staff, { ...command, action: "void", reason: "Duplicado" }, () => now)).toBe("ok");
    const [cancelled] = await db.select().from(schema.appointments);
    expect(cancelled).toMatchObject({ status: "CANCELLED", voidedAt: now, voidedByStaffId: BARBER, ownerAlertAt: now });
    expect(await queue.add(staff, { staffId: BARBER, area: "BARBERIA", quantity: 3 }, now)).toBe("ok");
    const entries = await queue.list();
    expect(entries).toHaveLength(3);
    expect(entries.every((entry) => entry.durationMinutes === 45)).toBe(true);
    expect(await queue.change(staff, entries[0].id, { action: "down" }, now)).toBe("ok");
    expect((await queue.list())[1].id).toBe(entries[0].id);
    expect(await queue.change(staff, entries[0].id, { action: "remove" }, now)).toBe("forbidden");
    expect(await queue.change(owner, entries[0].id, { action: "remove" }, now)).toBe("ok");
    expect(await queue.list()).toHaveLength(2);
    const [removed] = await db.select().from(waitingQueue).where(eq(waitingQueue.id, entries[0].id));
    expect(removed).toMatchObject({ status: "CANCELLED", voidedAt: now, voidedByStaffId: OTHER_BARBER });
    expect(await station.operate(owner, { action: "seat-queue", staffId: BARBER }, () => now)).toBe("ok");
    const live = (await db.select().from(schema.appointments).where(eq(schema.appointments.status, "IN_PROGRESS")))[0];
    expect(live.customerName).toContain("Turno #");
    expect(await station.operate(owner, { action: "finish", staffId: BARBER, appointmentId: live.id }, () => now)).toBe("conflict");
    expect(await station.operate(owner, { action: "finish", staffId: BARBER, appointmentId: live.id, serviceId: CORTE }, () => now)).toBe("ok");
    expect(await station.operate(owner, { action: "void", staffId: BARBER, appointmentId: live.id }, () => now)).toBe("ok");
  });

  test("una cita sin definir de Barbería aparece en Agenda con 45 minutos reservados", async () => {
    const appointment = (await new CreateAppointmentUseCase(deps).execute({ source: "WHATSAPP", barberId: BARBER, serviceIds: [], pendingService: true, customer: { name: "Habitual", phone: "900000123" }, start: utc("15:00") })).appointment;
    expect(appointment.slot.durationMinutes).toBe(45);
    const agenda = await new GetAgendaUseCase({ ...deps, confirmations: new DrizzleConfirmationRepository(db) }).execute({ date: DATE });
    const item = agenda.items.find((row) => row.id === appointment.id)!;
    expect(item.services).toEqual(["Por definir"]);
    expect((Date.parse(item.end) - Date.parse(item.start)) / 60_000).toBe(45);
    await expect(new ChangeAppointmentStatusUseCase(deps).execute({ id: appointment.id, status: AppointmentStatus.COMPLETED })).rejects.toThrow();
  });

  test("reservas grupales seguidas y paralelas se guardan completas ante reservas simultáneas", async () => {
    await db.insert(schema.barbers).values({ id: OTHER_BARBER, name: "Barbero B" });
    await deps.schedule.saveBusinessHours(1, [{ openMinute: 600, closeMinute: 780 }]);
    const groups = new BookGroupUseCase({ ...deps, saveMany: (entries, customer) => deps.appointments.saveMany(entries, customer) });
    const input = { customer: { name: "Familia", phone: null }, area: "barberia" as const, mode: "sequential" as const,
      people: [{ serviceId: CORTE }, { serviceId: null }], barberId: BARBER, start: utc("15:00") };
    const plan = await groups.preview(input);
    expect(plan.map((member) => member.durationMinutes)).toEqual([30, 45]);
    expect(plan[0].end).toEqual(plan[1].start);
    const results = await Promise.allSettled([groups.execute(input), groups.execute(input)]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const stored = await db.select().from(schema.appointments);
    expect(stored).toHaveLength(2);
    expect(new Set(stored.map((row) => row.groupId)).size).toBe(1);
    expect(stored.filter((row) => row.isServicePendingDefinition)).toHaveLength(1);
    const [customer] = await deps.customers.findByIds([stored[0].customerId]);
    expect(customer.phone).toBeNull();
    expect(await db.select().from(schema.customers)).toHaveLength(1);
    const parallel = await groups.preview({ ...input, mode: "parallel", start: utc("17:00"), barberId: null });
    expect(new Set(parallel.map((member) => member.barberId)).size).toBe(2);
    const group = await deps.appointments.findInRange(TimeSlot.ofMinutes(utc("15:00"), 100));
    expect(await deps.appointments.changeGroup(group, utc("15:30"), NOW)).toBe(true);
    const moved = await deps.appointments.findInRange(TimeSlot.ofMinutes(utc("15:30"), 100));
    expect(moved.map((appointment) => appointment.slot.start.toISOString()).sort()).toEqual([utc("15:30").toISOString(), utc("16:00").toISOString()]);
    expect(await deps.appointments.changeGroup(moved, null, NOW)).toBe(true);
  });

  test("agenda proyecta la atención actual más la cola y excluye una ausencia", async () => {
    const now = utc("15:05");
    const customer = { id: crypto.randomUUID(), name: "Atendido", phone: null };
    await db.insert(schema.customers).values(customer);
    await db.insert(schema.appointments).values({ id: crypto.randomUUID(), barberId: BARBER, customerId: customer.id, customerName: customer.name, startsAt: utc("15:00"), endsAt: utc("15:30"), startedAt: utc("15:00"), status: "IN_PROGRESS", source: "WALK_IN" });
    await db.insert(waitingQueue).values(Array.from({ length: 2 }, () => ({ staffId: BARBER, area: "BARBERIA" as const, groupId: crypto.randomUUID(), name: "En espera", serviceId: CORTE, durationMinutes: 30, isServicePendingDefinition: false })));
    const availability = new GetAvailableSlotsUseCase({ ...deps, now: () => now, projectQueue: (id, instant) => projectQueueSlot(db, id, instant) });
    const query = { barberId: BARBER, serviceIds: [CORTE], date: DATE };
    expect((await availability.execute(query)).map((slot) => slot.start)).toEqual([utc("16:30")]);
    await db.insert(schema.scheduleBlocks).values({ barberId: BARBER, startsAt: utc("16:30"), endsAt: utc("17:00"), reason: "Permiso" });
    expect(await availability.execute(query)).toEqual([]);
  });

  test("avisa los conflictos sin teléfono, limita reasignaciones al área y vence la ausencia diaria", async () => {
    const spa = crypto.randomUUID();
    await db.insert(schema.barbers).values([{ id: OTHER_BARBER, name: "Barbero B" }, { id: spa, name: "Estilista", areas: ["spa"] }]);
    const groups = new BookGroupUseCase({ ...deps, saveMany: (entries, customer) => deps.appointments.saveMany(entries, customer) });
    const { appointments: [appointment] } = await groups.execute({ customer: { name: "Sin teléfono", phone: null }, area: "barberia", mode: "sequential", people: [{ serviceId: CORTE }], barberId: BARBER, start: utc("15:30") });
    const absence = new DrizzleAbsenceRepository(db);
    const now = utc("15:00");
    const input = { barberId: BARBER, from: DATE, to: DATE, reason: "Ausente hoy", quick: true };
    const [conflict] = await absence.inspect(input, now);
    expect(conflict).toMatchObject({ id: appointment.id, phone: null, alternatives: [{ id: OTHER_BARBER, name: "Barbero B" }] });
    expect(await absence.confirm(input, now, [])).toHaveLength(1);
    await expect(absence.reassign(input, appointment.id, "appointment", spa, now)).rejects.toThrow("alternativa");
    await absence.reassign(input, appointment.id, "appointment", OTHER_BARBER, now);
    expect(await absence.confirm(input, now, [])).toEqual([]);
    expect(await absence.absenceId(BARBER, now)).not.toBeNull();
    expect(await absence.absenceId(BARBER, new Date("2026-11-03T05:00:00Z"))).toBeNull();
    expect((await deps.appointments.findById(appointment.id))?.barberId).toBe(OTHER_BARBER);
  });

  test("el catálogo elimina servicios sin referencias y conserva historial al archivar", async () => {
    const catalog = new ManageCatalogUseCase(deps);
    await catalog.saveService({ name: "Servicio temporal", description: "Descripción de prueba", durationMinutes: 30, priceCents: 1500, active: true });
    const temporary = (await catalog.listServices()).find((service) => service.name === "Servicio temporal")!;
    expect(temporary.description).toBe("Descripción de prueba");
    expect(await catalog.deleteService(temporary.id)).toBe("deleted");
    expect(await db.query.services.findFirst({ where: (s, { eq }) => eq(s.id, temporary.id) })).toBeUndefined();

    const booked = await book(utc("15:00"));
    await expect(catalog.deleteService(CORTE)).rejects.toThrow("1 citas futuras");
    expect(await deps.services.findByIds([CORTE])).toHaveLength(1);

    const laterCatalog = new ManageCatalogUseCase({ ...deps, now: () => utc("18:00") });
    expect(await laterCatalog.deleteService(CORTE)).toBe("archived");
    expect(await db.query.services.findFirst({ where: (s, { eq }) => eq(s.id, CORTE) })).toMatchObject({ active: false, deletedAt: utc("18:00") });
    expect(await deps.services.findByIds([CORTE])).toEqual([]);
    expect(await deps.services.findAllActive()).toEqual([]);
    expect(await laterCatalog.listServices()).toEqual([]);
    expect((await deps.appointments.findById(booked.id))?.services).toEqual(booked.services);
    await expect(laterCatalog.saveService({ ...temporary, id: CORTE })).rejects.toThrow("ya no está disponible");
  });

  test("productos se eliminan sin referencias y se archivan con compras históricas", async () => {
    const catalog = new ManageCatalogUseCase(deps);
    await catalog.saveProduct({ name: "Temporal", priceCents: 2000, active: true });
    const id = (await catalog.listProducts()).find((product) => product.name === "Temporal")!.id;
    expect(await catalog.deleteProduct(id)).toBe("deleted");
    expect(await db.query.products.findFirst({ where: (p, { eq }) => eq(p.id, id) })).toBeUndefined();
    const booked = await book(utc("15:00"));
    expect(await catalog.deleteProduct(CERA)).toBe("archived");
    expect(await deps.products.findAllActive()).toEqual([]);
    expect((await deps.appointments.findById(booked.id))?.products).toEqual(booked.products);
  });

  test("el seed se puede repetir y conserva el profesional asociado a citas existentes", async () => {
    const appointment = await book(utc("15:00"));
    await db.execute(sql`UPDATE barbers SET name = 'keyler' WHERE id = ${BARBER}`);
    const seed = readFileSync("src/infrastructure/db/migrations/0019_seed_staff_profiles.sql", "utf8");
    await db.execute(sql.raw(seed));
    await db.execute(sql.raw(seed));
    const staff = new DrizzleStaffRepository(db);
    const team = await staff.listTeam();
    expect(team.map(({ slug, area, role }) => ({ slug, area, role }))).toEqual([
      { slug: "luis", area: "BARBERIA", role: "OWNER" }, { slug: "jessi", area: "SPA", role: "STAFF" },
      { slug: "keyler", area: "BARBERIA", role: "STAFF" }, { slug: "miguel", area: "BARBERIA", role: "STAFF" },
    ]);
    expect(team.find((profile) => profile.slug === "keyler")?.staffId).toBe(appointment.barberId);
    const chair = await new GetStaffDayUseCase(deps.appointments).execute(BARBER, utc("14:00"));
    expect(chair).toEqual([expect.objectContaining({ id: appointment.id, services: ["Corte"] })]);
    expect(chair[0]).not.toHaveProperty("totalCents");
    expect(await new GetStaffDayUseCase(deps.appointments).execute(team[0].staffId, utc("14:00"))).toEqual([]);
  });

  test("reutiliza Keyler con nombre normalizable y slug heredado sin crear un quinto perfil", async () => {
    const appointment = await book(utc("15:00"));
    await db.execute(sql`UPDATE barbers SET name = '  KÉYLER  ', slug = 'fase-1-keyler', areas = ARRAY['spa'] WHERE id = ${BARBER}`);
    const seed = readFileSync("src/infrastructure/db/migrations/0019_seed_staff_profiles.sql", "utf8");
    await db.execute(sql.raw(seed));
    await db.execute(sql.raw(seed));
    const team = await new DrizzleStaffRepository(db).listTeam();
    expect(team).toHaveLength(4);
    expect(team.find((profile) => profile.slug === "keyler")).toMatchObject({
      staffId: BARBER, name: "Keyler", role: "STAFF", area: "BARBERIA",
    });
    expect((await deps.appointments.findById(appointment.id))?.barberId).toBe(BARBER);
  });

  test("la reconciliación cede el slug canónico vacío al perfil heredado con citas sin borrar IDs", async () => {
    const appointment = await book(utc("15:00"));
    await db.execute(sql`UPDATE barbers SET name = ' Keyler ', slug = 'fase-1-keyler' WHERE id = ${BARBER}`);
    await db.insert(schema.barbers).values({ id: OTHER_BARBER, name: "Keyler", slug: "keyler" });
    const reconcile = readFileSync("src/infrastructure/db/migrations/0022_reconcile_staff_profiles.sql", "utf8");
    await db.execute(sql.raw(reconcile));
    await db.execute(sql.raw(reconcile));
    const team = await new DrizzleStaffRepository(db).listTeam();
    expect(team.filter((profile) => profile.isActive)).toHaveLength(4);
    expect(team.find((profile) => profile.slug === "keyler")).toMatchObject({ staffId: BARBER, isActive: true });
    expect(team.find((profile) => profile.staffId === OTHER_BARBER)).toMatchObject({ slug: null, isActive: false });
    expect((await deps.appointments.findById(appointment.id))?.barberId).toBe(BARBER);
  });

  test("retira los perfiles demo conservando sus citas y permite altas reales posteriores", async () => {
    const appointment = await book(utc("15:00"));
    await db.execute(sql`UPDATE barbers SET name = '  LÚCÍA  ', slug = 'fase-1-lucia', pin_hash = 'hash-historico' WHERE id = ${BARBER}`);
    await db.insert(schema.barbers).values([
      { name: "Carlos" }, { name: "Juan" }, { name: "Barbero invitado" }, { name: "Estilista invitada" },
    ]);
    const seed = readFileSync("src/infrastructure/db/migrations/0019_seed_staff_profiles.sql", "utf8");
    await db.execute(sql.raw(seed));
    // Incluso si un perfil canónico se renombró, su slug real lo protege.
    await db.execute(sql`UPDATE barbers SET name = 'Carlos' WHERE slug = 'keyler'`);
    const migration = readFileSync("src/infrastructure/db/migrations/0023_retire_demo_staff.sql", "utf8")
      .split("--> statement-breakpoint")[1];
    await db.execute(sql.raw(migration));
    await db.execute(sql.raw(migration));

    const [legacy] = await db.select().from(schema.barbers).where(sql`${schema.barbers.id} = ${BARBER}`);
    expect(legacy).toMatchObject({ active: false, isDemo: true, tokenVersion: 2, pinHash: "hash-historico" });
    const canonical = (await new DrizzleStaffRepository(db).listActiveStations()).find((b) => b.slug === "keyler");
    expect(canonical).toMatchObject({ name: "Carlos" });
    await db.execute(sql`UPDATE barbers SET name = 'Keyler' WHERE slug = 'keyler'`);
    const expected = ["Jessi", "Keyler", "Luis", "Miguel"];
    expect((await deps.barbers.findAllActive()).map((b) => b.name)).toEqual(expected);
    expect((await new DrizzleStaffRepository(db).listActiveStations()).map((b) => b.name)).toEqual(expected);
    expect((await deps.appointments.findById(appointment.id))?.barberId).toBe(BARBER);
    const agenda = await new GetAgendaUseCase({ ...deps, confirmations: new DrizzleConfirmationRepository(db) }).execute({ date: DATE });
    expect(agenda.activeBarbers).toEqual(expected);
    expect(agenda.items).toContainEqual(expect.objectContaining({ id: appointment.id, barberName: "  LÚCÍA  " }));

    // La exclusión se persistió por identidad, no es una lista negra de nombres.
    await db.insert(schema.barbers).values({ name: "Carlos", slug: "staff-real-carlos" });
    expect((await deps.barbers.findAllActive()).map((b) => b.name)).toEqual(["Carlos", ...expected]);
  });

  test("admite exactamente 10 intentos simultáneos por IP y reinicia tras 15 minutos", async () => {
    const secret = "secreto pruebas";
    const attempts = await Promise.all(Array.from({ length: 12 }, () => consumePinAttempt(db, "192.0.2.20", secret, NOW)));
    expect(attempts.filter((attempt) => attempt === 0)).toHaveLength(10);
    expect(attempts.filter(Boolean)).toEqual([900, 900]);
    expect(await consumePinAttempt(db, "192.0.2.21", secret, NOW)).toBe(0);
    expect(await consumePinAttempt(db, "192.0.2.20", secret, new Date(NOW.getTime() + 900_000))).toBe(0);
  });

  test("Equipo muestra las citas futuras del perfil aunque esté inactivo", async () => {
    const appointment = await book(utc("15:00"));
    await db.execute(sql`UPDATE appointments SET starts_at = now() + interval '1 day', ends_at = now() + interval '1 day 30 minutes' WHERE id = ${appointment.id}`);
    await db.execute(sql`UPDATE barbers SET active = false WHERE id = ${BARBER}`);
    const profile = (await new DrizzleStaffRepository(db).listTeam()).find(({ staffId }) => staffId === BARBER);
    expect(profile).toMatchObject({ isActive: false, upcoming: 1 });
  });

  test("el cambio de PIN levanta el bloqueo e invalida la sesión previa de PostgreSQL", async () => {
    const secret = "secreto para integración de PIN";
    const staff = new DrizzleStaffRepository(db);
    const original = await hashStaffPin("5049", secret);
    await db.execute(sql`UPDATE barbers SET slug = 'keyler', pin_hash = ${original} WHERE id = ${BARBER}`);
    await db.insert(schema.barbers).values({ id: OTHER_BARBER, name: "Luis", slug: "luis", isOwner: true });
    const auth = new AuthenticateStaffUseCase({ staff, verifyPin: (pin, hash) => verifyStaffPin(pin, hash, secret), now: () => NOW });
    const login = await auth.execute("keyler", "5049");
    expect(login).toMatchObject({ staffId: BARBER, role: "STAFF", tokenVersion: 1 });
    if (!login) throw new Error("Faltó la sesión de prueba");
    const token = createSessionToken(login, secret, NOW);
    const check = () => resolveStaffSession(token, secret, NOW, (id) => staff.findAccount(id));
    expect(await check()).not.toBeNull();
    const hash = await hashStaffPin("7382", secret);
    expect(await staff.resetPin(login, BARBER, "STAFF", hash, NOW)).toBe(false);
    await db.execute(sql`UPDATE barbers SET permanently_locked = true, failed_pin_attempts = 8 WHERE id = ${BARBER}`);
    expect(await auth.execute("keyler", "5049")).toBeNull();
    expect(await staff.resetPin({ staffId: OTHER_BARBER, role: "OWNER", tokenVersion: 1 }, BARBER, "STAFF", hash, NOW)).toBe(true);
    expect(await check()).toBeNull();
    expect(await auth.execute("keyler", "5049")).toBeNull();
    expect(await auth.execute("keyler", "7382")).toMatchObject({ tokenVersion: 2 });
    expect(await deps.barbers.findById(BARBER)).not.toHaveProperty("pinHash");
  });

  test("la bandeja conserva un lote fallido, lo recupera y evita reprocesar ids completados", async () => {
    const inbox = new DrizzleProcessedMessageRepository(db);
    const phone = "51900000001";
    const messages = ["quiero fade", "mañana"].map((text, index) => ({ batchable: true, message: { id: `wamid.${index}`, from: phone, text } }));
    const ids = messages.map(({ message }) => message.id);
    expect(await inbox.enqueue(messages)).toEqual(messages);
    expect(await inbox.enqueue(messages)).toEqual([]);
    await expect(inbox.runQueued(phone, ids, async () => { throw new Error("asistente no disponible"); })).rejects.toThrow("asistente no disponible");
    expect(await inbox.queued()).toEqual(messages);
    const handle = vi.fn(async () => "atendido");
    const outcomes = await Promise.all([inbox.runQueued(phone, ids, handle), inbox.runQueued(phone, ids, handle)]);
    expect(outcomes.filter(Boolean)).toEqual(["atendido"]);
    expect(handle).toHaveBeenCalledExactlyOnceWith(messages.map(({ message }) => message));
    expect(await inbox.queued()).toEqual([]);
    expect(await inbox.enqueue(messages)).toEqual([]);
  });

  test("el estado combina el borrador y consume una propuesta una sola vez por celular", async () => {
    const first = new DrizzleConversationStateRepository(db);
    const second = new DrizzleConversationStateRepository(db);
    const phone = "51900000001";
    const action = { kind: "BOOKING_OFFER" as const, allowConsultation: false,
      booking: { serviceIds: [CORTE], barberId: BARBER, customerName: "Pedro", startTime: "2026-11-02T10:00:00-05:00" } };
    await first.mergeDraft(phone, { serviceIds: [CORTE], time: "10:00" }, NOW);
    const now = new Date(NOW.getTime() + 10 * 60_000);
    await second.mergeDraft(phone, { customerName: "Pedro", time: "10:30" }, now);
    await first.savePending(phone, action, now);
    expect(await second.read(phone, now)).toEqual({ draft: { serviceIds: [CORTE], time: "10:30", customerName: "Pedro" }, pending: action });
    expect(await second.takePending("51900000002", now)).toBeNull();
    const actions = await Promise.all([first.takePending(phone, now), second.takePending(phone, now)]);
    expect(actions.filter(Boolean)).toEqual([action]);
    await first.savePending(phone, action, now);
    expect(await second.takePending(phone, new Date(now.getTime() + 30 * 60_000))).toBe("expired");
    expect(await second.read(phone, new Date(now.getTime() + 45 * 60_000))).toEqual({ draft: null, pending: null });
    await second.mergeDraft(phone, { date: DATE }, new Date(now.getTime() + 45 * 60_000));
    expect((await first.read(phone, new Date(now.getTime() + 46 * 60_000))).draft).toEqual({ date: DATE });
  });

  test("historial de atención filtra por cliente y devuelve dos citas completadas", async () => {
    const repo = new DrizzleAppointmentRepository(db);
    const complete = async (start: Date, phone?: string) => {
      const appointment = await book(start, phone);
      await repo.updateStatus(Appointment.restore({ ...appointment, status: AppointmentStatus.COMPLETED }), appointment.status);
      return appointment;
    };
    await deps.schedule.saveBusinessHours(1, [{ openMinute: 600, closeMinute: 780 }]);
    const first = await complete(utc("15:00"));
    const second = await complete(utc("15:30"));
    const third = await complete(utc("16:00"));
    const other = await complete(utc("16:30"), "900000002");
    await book(utc("15:00"));
    expect((await repo.findRecentCompleted(first.customerId)).map((appointment) => appointment.id)).toEqual([third.id, second.id]);
    expect((await repo.findRecentCompleted(other.customerId)).map((appointment) => appointment.id)).toEqual([other.id]);
  });

  test("un corte a consultar usa setenta minutos y queda fuera del catálogo", async () => {
    await db.insert(schema.services).values({ id: CONSULTATION_CUT_ID, name: "Corte a consultar", durationMinutes: 70, priceCents: 0 });
    const availability = new GetAvailableSlotsUseCase(deps);
    const query = { barberId: BARBER, serviceIds: [CONSULTATION_CUT_ID], date: DATE };
    expect((await deps.services.findAllActive()).some((service) => service.id === CONSULTATION_CUT_ID)).toBe(false);
    await expect(availability.execute(query)).rejects.toThrow();
    const slots = await availability.execute({ ...query, allowConsultation: true });
    expect(slots.every((slot) => slot.durationMinutes === 70)).toBe(true);
    expect(slots.some((slot) => slot.start.getTime() === utc("16:00").getTime())).toBe(false);
    const { appointment } = await new CreateAppointmentUseCase(deps).execute({
      barberId: BARBER, serviceIds: [CONSULTATION_CUT_ID], allowConsultation: true,
      customer: { name: "Cliente Prueba", phone: "900000001" }, start: utc("15:00"),
    });
    expect(appointment.slot.durationMinutes).toBe(70);
    expect(appointment.services[0].name).toBe("Corte a consultar");
  });

  test("reserva de punta a punta y la lee de vuelta con sus líneas", async () => {
    await db.insert(schema.scheduleBlocks).values({ barberId: null, startsAt: utc("16:30"), endsAt: utc("17:00") });
    const booked = await book(utc("15:30"));

    const slots = await new GetAvailableSlotsUseCase(deps).execute({ barberId: BARBER, serviceIds: [CORTE], date: DATE });
    expect(slots.map((s) => s.start.toISOString().slice(11, 16))).toEqual(["15:00", "16:00"]);

    const [stored] = await deps.appointments.findByBarberInRange(BARBER, TimeSlot.create(utc("00:00"), utc("23:00")));
    expect(stored.createdAt).toBeInstanceOf(Date);
    expect(stored).toEqual({ ...booked, createdAt: stored.createdAt });
    expect(stored.totalCents).toBe(3000 + 2 * 2500);
    expect((await deps.customers.findByPhone("51900000001"))?.id).toBe(booked.customerId);
  });

  test("la base rechaza un solape aunque el caso de uso no lo vea (reservas simultáneas)", async () => {
    const first = await book(utc("15:00"));
    const rival = Appointment.book({
      id: crypto.randomUUID(),
      barberId: BARBER,
      customerId: first.customerId,
      customerName: "Rival",
      start: utc("15:15"),
      bookedAt: NOW,
      services: first.services,
      products: [],
    });
    await expect(deps.appointments.save(rival)).rejects.toThrow(SlotUnavailableError);
  });

  test("una cita en riesgo deja tomar su hueco; si ya lo tomaron, no puede volver a confirmarse", async () => {
    const first = await book(utc("15:00"));
    const atRisk = first.changeStatus(AppointmentStatus.AT_RISK);
    expect(await deps.appointments.updateStatus(atRisk, AppointmentStatus.PENDING)).toBe(true);
    const rival = Appointment.book({ ...first, id: crypto.randomUUID(), customerName: "Rival", start: utc("15:00"), bookedAt: NOW });
    await deps.appointments.save(rival);
    await expect(
      deps.appointments.updateStatus(atRisk.changeStatus(AppointmentStatus.CONFIRMED), AppointmentStatus.AT_RISK),
    ).rejects.toThrow(SlotUnavailableError);
    expect((await deps.appointments.findById(first.id))?.status).toBe(AppointmentStatus.AT_RISK);
  });

  test("tomar un hueco en riesgo vence la cita anterior en la misma transacción", async () => {
    const first = await book(utc("15:00"));
    const atRisk = first.changeStatus(AppointmentStatus.AT_RISK);
    await deps.appointments.updateStatus(atRisk, AppointmentStatus.PENDING);
    const hunter = Appointment.book({ ...first, id: crypto.randomUUID(), start: utc("15:00"), bookedAt: utc("14:50") });
    await deps.appointments.save(hunter, [atRisk]);
    expect((await deps.appointments.findById(first.id))?.status).toBe(AppointmentStatus.EXPIRED);
    expect((await deps.appointments.findById(hunter.id))?.status).toBe(AppointmentStatus.CONFIRMED);
  });

  test("si el cliente en riesgo confirmó justo antes, la nueva reserva no se guarda", async () => {
    const first = await book(utc("15:00"));
    const atRisk = first.changeStatus(AppointmentStatus.AT_RISK);
    await deps.appointments.updateStatus(atRisk, AppointmentStatus.PENDING);
    await deps.appointments.updateStatus(atRisk.changeStatus(AppointmentStatus.CONFIRMED), AppointmentStatus.AT_RISK);
    const hunter = Appointment.book({ ...first, id: crypto.randomUUID(), start: utc("15:00"), bookedAt: utc("14:50") });
    await expect(deps.appointments.save(hunter, [atRisk])).rejects.toThrow(SlotUnavailableError);
    expect(await deps.appointments.findById(hunter.id)).toBeNull();
    expect((await deps.appointments.findById(first.id))?.status).toBe(AppointmentStatus.CONFIRMED);
  });

  test("mover una cita ocupada o modificada conserva la hora vigente", async () => {
    const booked = await book(utc("15:00"));
    const second = await book(utc("16:00"), "900000002");
    const start = new Date(Date.now() + 7 * 86400_000);
    start.setUTCHours(15, 0, 0, 0);
    for (let weekday = 0; weekday < 7; weekday++) await deps.schedule.saveBusinessHours(weekday, [{ openMinute: 600, closeMinute: 900 }]);
    const repository = new DrizzleAppointmentRepository(db);
    const original = Appointment.restore({ ...booked, slot: TimeSlot.ofMinutes(start, 30) });
    const occupied = TimeSlot.ofMinutes(new Date(start.getTime() + 3600_000), 30);
    await deps.appointments.save(original);
    await deps.appointments.save(Appointment.restore({ ...second, slot: occupied }));
    expect(await repository.moveIfCurrent(original, occupied)).toBe(false);
    expect((await deps.appointments.findById(original.id))?.slot.start).toEqual(start);
    const available = TimeSlot.ofMinutes(new Date(start.getTime() + 7200_000), 30);
    expect(await repository.moveIfCurrent(original, available)).toBe(true);
    expect(await repository.moveIfCurrent(original, original.slot)).toBe(false);
    const moved = await deps.appointments.findById(original.id);
    expect(moved?.slot.start).toEqual(available.start);
    const otherBarber = "00000000-0000-4000-8000-000000000002";
    await db.insert(schema.barbers).values({ id: otherBarber, name: "Barbero B" });
    expect(await repository.moveIfCurrent(moved!, available, otherBarber)).toBe(true);
    expect(await repository.moveIfCurrent(moved!, available, otherBarber)).toBe(false);
    expect(await deps.appointments.findById(original.id)).toMatchObject({
      id: original.id, barberId: otherBarber, services: original.services, products: original.products,
    });
  });

  test("el aviso de -35 min se marca una sola vez, y solo si sigue pendiente", async () => {
    const booked = await book(utc("15:00"));
    const other = await book(utc("16:00"), "900000002");
    expect(await deps.appointments.claimReminder(booked.id, utc("14:25"))).toBe(true);
    expect(await deps.appointments.claimReminder(booked.id, utc("14:30"))).toBe(false); // otro cron a la vez
    await deps.appointments.releaseReminder(booked.id); // el aviso no salió
    expect(await deps.appointments.claimReminder(booked.id, utc("14:30"))).toBe(true);
    await deps.appointments.updateStatus(other.changeStatus(AppointmentStatus.CONFIRMED), AppointmentStatus.PENDING);
    expect(await deps.appointments.claimReminder(other.id, utc("15:25"))).toBe(false);
    const sent = await db.select({ at: schema.appointments.reminderSentAt }).from(schema.appointments).where(sql`id = ${booked.id}`);
    expect(sent).toEqual([{ at: utc("14:30") }]);
  });

  test("guarda cuándo se confirmó la cita", async () => {
    const booked = await book(utc("15:00"));
    const confirmedAt = async () =>
      (await db.select({ at: schema.appointments.confirmedAt }).from(schema.appointments)).map((r) => r.at);
    expect(await confirmedAt()).toEqual([null]);
    await deps.appointments.updateStatus(booked.changeStatus(AppointmentStatus.CONFIRMED), AppointmentStatus.PENDING);
    expect((await confirmedAt())[0]).toBeInstanceOf(Date);
  });

  test("dos reservas simultáneas de un cliente nuevo comparten cliente", async () => {
    const [a, b] = await Promise.all([book(utc("15:00"), "900000003"), book(utc("16:00"), "+51 900 000 003")]);
    expect(a.customerId).toBe(b.customerId);
  });

  test("cuenta las citas futuras del cliente en la base", async () => {
    await deps.schedule.saveBusinessHours(1, [{ openMinute: 600, closeMinute: 780 }]);
    await book(utc("15:00"));
    await book(utc("15:30"));
    await expect(book(utc("16:00"))).rejects.toThrow(TooManyActiveAppointmentsError);
  });

  test("la agenda lee citas, clientes y barberos, y confirmar las saca de pendientes", async () => {
    const booked = await book(utc("15:00"));
    const getAgenda = new GetAgendaUseCase({ ...deps, confirmations: new DrizzleConfirmationRepository(db) });

    const before = await getAgenda.execute({ date: DATE });
    expect(before.pending.map((i) => i.id)).toEqual([booked.id]);
    expect(before.items[0]).toMatchObject({
      customerName: "Cliente Prueba",
      phone: "51900000001",
      barberName: "Barbero A",
      services: ["Corte"],
      products: ["2 × Cera"],
    });

    await new ChangeAppointmentStatusUseCase(deps).execute({ id: booked.id, status: AppointmentStatus.CONFIRMED });
    const after = await getAgenda.execute({ date: DATE });
    expect(after.pending).toEqual([]);
    expect(after.items[0].status).toBe(AppointmentStatus.CONFIRMED);
    expect((await deps.appointments.findById(booked.id))?.services).toEqual(booked.services);
  });

  describe("administración", () => {
    test("editar un precio se ve en el catálogo y no altera una cita ya reservada", async () => {
      const booked = await book(utc("15:00"));
      const catalog = new ManageCatalogUseCase(deps);
      await catalog.saveService({ id: CORTE, name: "Corte", durationMinutes: 30, priceCents: 9900, active: true });

      expect((await deps.services.findByIds([CORTE]))[0].priceCents).toBe(9900);
      expect((await deps.appointments.findById(booked.id))?.totalCents).toBe(booked.totalCents);
    });

    test("lo oculto sale del catálogo público pero sigue en el panel", async () => {
      const catalog = new ManageCatalogUseCase(deps);
      await catalog.saveProduct({ id: CERA, name: "Cera", priceCents: 2500, active: false });
      expect(await deps.products.findAllActive()).toEqual([]);
      expect(await catalog.listProducts()).toHaveLength(1);
    });

    test("un alta nueva aparece en el catálogo", async () => {
      const catalog = new ManageCatalogUseCase(deps);
      await catalog.saveBarber({ name: "Barbero C", active: true });
      expect((await catalog.listBarbers()).map((b) => b.name)).toEqual(["Barbero A", "Barbero C"]);
    });

    test("isOwner hace ida y vuelta, y solo puede haber un dueño", async () => {
      await deps.barbers.save({ id: BARBER, name: "Barbero A", active: true, isOwner: true });
      expect((await deps.barbers.findById(BARBER))?.isOwner).toBe(true);
      await expect(deps.barbers.save({ id: crypto.randomUUID(), name: "Otro", active: true, isOwner: true })).rejects.toThrow();
    });

    test("area y areas hacen ida y vuelta", async () => {
      const id = crypto.randomUUID();
      await deps.services.save({ id, name: "Manicure", durationMinutes: 60, priceCents: 4000, active: true, area: "spa" });
      expect((await deps.services.findByIds([id]))[0].area).toBe("spa");
      await deps.barbers.save({ id: BARBER, name: "Barbero A", active: true, areas: ["barberia", "spa"] });
      expect((await deps.barbers.findById(BARBER))?.areas).toEqual(["barberia", "spa"]);
      await expect(deps.barbers.save({ id: BARBER, name: "Barbero A", active: true, areas: [] })).rejects.toThrow();
    });

    test("cambiar el horario de un día cambia las horas ofrecidas", async () => {
      await new ManageScheduleUseCase(deps).saveDayHours(1, [{ openMinute: 660, closeMinute: 710 }]);
      const slots = await new GetAvailableSlotsUseCase(deps).execute({ barberId: BARBER, serviceIds: [CORTE], date: DATE });
      expect(slots.map((s) => s.start.toISOString().slice(11, 16))).toEqual(["16:00"]);
    });

    test("cerrar un día lo deja sin horas", async () => {
      await new ManageScheduleUseCase(deps).saveDayHours(1, []);
      expect(await new GetAvailableSlotsUseCase(deps).execute({ barberId: BARBER, serviceIds: [CORTE], date: DATE })).toEqual([]);
    });

    test("un bloqueo quita sus horas y al borrarlo vuelven", async () => {
      const schedule = new ManageScheduleUseCase(deps);
      const hours = () => new GetAvailableSlotsUseCase(deps).execute({ barberId: BARBER, serviceIds: [CORTE], date: DATE });
      const before = (await hours()).length;

      await schedule.addBlock({ barberId: null, slot: TimeSlot.create(utc("15:00"), utc("16:00")), reason: "Feriado" });
      expect((await hours()).length).toBe(before - 2);

      const [block] = await schedule.listBlocks();
      expect(block).toMatchObject({ barberName: null, reason: "Feriado" });
      await schedule.removeBlock(block.id);
      expect((await hours()).length).toBe(before);
    });
  });

  test("suscripciones push: una por dispositivo, se actualizan y se borran", async () => {
    const repo = new DrizzlePushSubscriptionRepository(db);
    const sub = { endpoint: "https://push.example/1", p256dh: "B".repeat(87), auth: "a".repeat(22) };
    await repo.save(sub);
    await repo.save({ ...sub, auth: "b".repeat(22) });
    await repo.save({ ...sub, endpoint: "https://push.example/2" });
    expect(await repo.findAll()).toHaveLength(2);
    expect((await repo.findAll()).find((s) => s.endpoint === sub.endpoint)?.auth).toBe("b".repeat(22));
    await repo.remove(sub.endpoint);
    expect((await repo.findAll()).map((s) => s.endpoint)).toEqual(["https://push.example/2"]);
  });

  test("confirmaciones: por código y por cita", async () => {
    const repo = new DrizzleConfirmationRepository(db);
    const first = await book(utc("15:00"));
    const second = await book(utc("16:00"), "900000002");
    await repo.save({ appointmentId: first.id, code: "KRT482", confirmBy: utc("10:00") });
    await repo.save({ appointmentId: second.id, code: "KRT482", confirmBy: utc("11:00") });

    // Mismo código para dos clientes: se devuelven ambos y decide quien llama.
    expect((await repo.findByCode("KRT482")).map((c) => c.appointmentId).sort()).toEqual([first.id, second.id].sort());
    expect(await repo.findByCode("AAA222")).toEqual([]);

    // Volver a guardar sustituye código y plazo.
    await repo.save({ appointmentId: second.id, code: "PQR789", confirmBy: utc("12:00") });
    expect(await repo.findByAppointments([second.id, "00000000-0000-4000-8000-000000000999"])).toEqual([
      { appointmentId: second.id, code: "PQR789", confirmBy: utc("12:00") },
    ]);
    expect(await repo.findByAppointments([])).toEqual([]);
  });

  test("cambiar estado solo si sigue como se leyó", async () => {
    const booked = await book(utc("15:00"));
    expect(await deps.appointments.updateStatus(booked.changeStatus(AppointmentStatus.CONFIRMED), AppointmentStatus.PENDING)).toBe(true);
    // Ya no está pendiente: ponerla en riesgo ahora pisaría la confirmación.
    expect(await deps.appointments.updateStatus(booked.changeStatus(AppointmentStatus.AT_RISK), AppointmentStatus.PENDING)).toBe(false);
    expect((await deps.appointments.findById(booked.id))?.status).toBe(AppointmentStatus.CONFIRMED);
  });

  test("conversación con el asistente: últimos turnos de las 2 últimas horas, en orden, y lo viejo se borra", async () => {
    const repo = new DrizzleConversationRepository(db);
    const at = (hhmm: string) => utc(hhmm);
    const twoHoursBefore = (d: Date) => new Date(d.getTime() - 2 * 3600_000);
    await repo.append("51900000001", [{ role: "user", content: "hola de ayer" }], new Date("2026-11-01T10:00:00Z"), new Date(0));
    await repo.append("51900000002", [{ role: "user", content: "otro cliente" }], at("09:00"), new Date(0));
    for (let i = 1; i <= 6; i++) {
      // Pregunta y respuesta en el mismo instante: el orden lo da la secuencia, no la hora.
      await repo.append("51900000001", [{ role: "user", content: `p${i}` }, { role: "assistant", content: `r${i}` }], at(`10:0${i}`), new Date(0));
    }
    const now = at("10:30");
    expect((await repo.recent("51900000001", twoHoursBefore(now), 10)).map((t) => t.content)).toEqual(
      ["p2", "r2", "p3", "r3", "p4", "r4", "p5", "r5", "p6", "r6"],
    );
    expect(await repo.recent("51900000001", twoHoursBefore(now), 10)).toContainEqual({ role: "assistant", content: "r6" });
    // Escribir borra lo de más de 2 horas, de cualquier celular.
    await repo.append("51900000001", [{ role: "user", content: "p7" }], now, twoHoursBefore(now));
    const left = await db.select({ content: schema.assistantMessages.content }).from(schema.assistantMessages);
    expect(left.map((r) => r.content)).not.toContain("hola de ayer");
    expect(left.map((r) => r.content)).toContain("otro cliente"); // 09:00, dentro de las 2 h
    // Contar: solo mensajes del cliente, de ese celular y desde `since` (borde incluido).
    expect(await repo.countUserTurns("51900000001", at("10:05"))).toBe(3); // p5, p6, p7
    expect(await repo.countUserTurns("51900000001", new Date(now.getTime() + 1))).toBe(0);
    expect(await repo.countUserTurns("51900000002", at("00:00"))).toBe(1);
  });

  test("conversaciones desde una hora: todos los celulares, sin lo anterior, en orden de id", async () => {
    const repo = new DrizzleConversationRepository(db);
    await repo.append("51900000001", [{ role: "user", content: "viejo" }], utc("07:00"), new Date(0));
    await repo.append("51900000001", [{ role: "user", content: "hola" }, { role: "assistant", content: "buenas" }], utc("09:00"), new Date(0));
    await repo.append("51900000002", [{ role: "user", content: "otro" }], utc("09:30"), new Date(0));
    expect(await repo.since(utc("08:00"))).toEqual([
      { phone: "51900000001", role: "user", content: "hola", at: utc("09:00") },
      { phone: "51900000001", role: "assistant", content: "buenas", at: utc("09:00") },
      { phone: "51900000002", role: "user", content: "otro", at: utc("09:30") },
    ]);
  });

  test("pausas del asistente: guardar, leer, sobrescribir y borrar", async () => {
    const repo = new DrizzleAssistantPauseRepository(db);
    expect(await repo.find("51900000001")).toBeNull();
    await repo.save("51900000001", { until: utc("10:00"), reason: "handoff" });
    expect(await repo.find("51900000001")).toEqual({ until: utc("10:00"), reason: "handoff" });
    await repo.save("51900000001", { until: utc("11:00"), reason: "luis" });
    expect(await repo.find("51900000001")).toEqual({ until: utc("11:00"), reason: "luis" });
    await repo.remove("51900000001");
    expect(await repo.find("51900000001")).toBeNull();
  });

  test("mensajes atendidos: de dos reclamos simultáneos del mismo aviso, solo uno lo consigue", async () => {
    const repo = new DrizzleProcessedMessageRepository(db);
    const claims = await Promise.all(Array.from({ length: 5 }, () => repo.claim("wamid.1")));
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(await repo.claim("wamid.2")).toBe(true);
    // Soltado (falló al atenderlo), el reintento de Meta lo vuelve a reclamar.
    await repo.release("wamid.1");
    expect(await repo.claim("wamid.1")).toBe(true);
    expect(await repo.claim("wamid.1")).toBe(false);
  });

  describe("ajustes de la web", () => {
    const site = () =>
      new ManageSiteUseCase({
        siteSettings: new DrizzleSiteSettingsRepository(db),
        services: new ServiceRepo(db),
        products: new DrizzleProductRepository(db),
        images: null,
        imageOptimizer: { toWebp: async (b) => b },
      });

    test("sin nada guardado da los valores por defecto", async () => {
      expect(await site().get()).toEqual(DEFAULT_SITE_SETTINGS);
    });

    test("guardar contacto no borra las secciones, y al revés", async () => {
      await site().saveSections({ ...DEFAULT_SITE_SETTINGS.sections, products: false });
      await site().saveContact({ whatsapp: "51900000000", mapsUrl: "https://maps.google.com/?q=Lima" });
      await site().saveSections({ ...DEFAULT_SITE_SETTINGS.sections, about: false });

      const settings = await site().get();
      expect(settings.contact).toEqual({ whatsapp: "51900000000", mapsUrl: "https://maps.google.com/?q=Lima" });
      expect(settings.sections).toEqual({ ...DEFAULT_SITE_SETTINGS.sections, about: false });
    });

    test("editar un servicio desde el panel no le borra la foto", async () => {
      const services = new ServiceRepo(db);
      const [corte] = await services.findByIds([CORTE]);
      await services.save({ ...corte, imageUrl: "/imagenes/00000000-0000-4000-8000-000000000009.webp" });

      await new ManageCatalogUseCase(deps).saveService({ id: CORTE, name: "Corte", durationMinutes: 30, priceCents: 4000, active: true });
      const [after] = await services.findByIds([CORTE]);
      expect(after).toMatchObject({ priceCents: 4000, imageUrl: "/imagenes/00000000-0000-4000-8000-000000000009.webp" });

      await services.save({ ...after, imageUrl: null });
      expect((await services.findByIds([CORTE]))[0].imageUrl).toBeNull();
    });

    test("editar un producto desde el panel no le borra la foto", async () => {
      const products = new DrizzleProductRepository(db);
      const [cera] = await products.findByIds([CERA]);
      await products.save({ ...cera, imageUrl: "/imagenes/00000000-0000-4000-8000-000000000009.webp" });

      await new ManageCatalogUseCase(deps).saveProduct({ id: CERA, name: "Cera", priceCents: 3000, active: true });
      const [after] = await products.findByIds([CERA]);
      expect(after).toMatchObject({ priceCents: 3000, imageUrl: "/imagenes/00000000-0000-4000-8000-000000000009.webp" });

      await products.save({ ...after, imageUrl: null });
      expect((await products.findByIds([CERA]))[0].imageUrl).toBeNull();
    });

    test("un enlace peligroso no se guarda", async () => {
      await expect(site().saveContact({ mapsUrl: "javascript:alert(1)" })).rejects.toThrow(InvalidSettingsError);
      expect((await site().get()).contact).toEqual({});
    });
  });

  describe("reservas simultáneas", () => {
    const race = (attempts: number, barberId: string | null) =>
      Promise.allSettled(
        Array.from({ length: attempts }, (_, i) =>
          new CreateAppointmentUseCase(deps).execute({
            barberId,
            serviceIds: [CORTE],
            customer: { name: `Cliente ${i}`, phone: `9000001${String(i).padStart(2, "0")}` },
            start: utc("15:00"),
          }),
        ),
      );

    test("de 10 personas a la misma hora solo una consigue la cita", async () => {
      const results = await race(10, BARBER);
      const failed = results.filter((r) => r.status === "rejected");
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(failed).toHaveLength(9);
      for (const r of failed) expect((r).reason).toBeInstanceOf(SlotUnavailableError);
      expect(await db.select().from(schema.appointments)).toHaveLength(1);
    });

    test("sin preferencia, cada barbero recibe una cita y nadie se solapa", async () => {
      await db.insert(schema.barbers).values({ id: OTHER_BARBER, name: "Barbero B" });
      const results = await race(6, null);
      const booked = results.flatMap((r) => (r.status === "fulfilled" ? [r.value.appointment.barberId] : []));
      expect(booked.toSorted()).toEqual([BARBER, OTHER_BARBER].toSorted());
      expect(await db.select().from(schema.appointments)).toHaveLength(2);
    });
  });

  test("cancelar libera el hueco también en la base", async () => {
    const first = await book(utc("15:00"));
    await deps.appointments.save(Appointment.restore({ ...first, status: AppointmentStatus.CANCELLED }));
    await expect(book(utc("15:00"), "900000002")).resolves.toBeInstanceOf(Appointment);
  });

  describe("asistente y ciclo de confirmaciones", () => {
    const report = { sent: 0, removed: 0, failed: 0 };
    function world() {
      const clock = { now: NOW };
      const sendTemplate = vi.fn(async () => {});
      const base = {
        ...deps,
        now: () => clock.now,
        confirmations: new DrizzleConfirmationRepository(db),
        siteSettings: new DrizzleSiteSettingsRepository(db),
        messaging: { sendText: async () => {}, sendTemplate },
        confirmationNumber: "51911111111",
        randomBytes: (n: number) => crypto.getRandomValues(new Uint8Array(n)),
      };
      const bot = new BotToolExecutor({
        ...base,
        availability: new GetAvailableSlotsUseCase(base),
        booking: new CreateAppointmentUseCase(base),
        confirmation: new BookingConfirmationUseCase(base),
        push: { notifyNewBooking: async () => report, notifyConfirmed: async () => report, notifyCancelled: async () => report },
      });
      const cycle = new ConfirmationCycleUseCase({ ...base, alerts: { notifyAtRisk: async () => report } });
      const at = (hhmm: string) => {
        clock.now = utc(hhmm);
        return cycle.run();
      };
      return { bot, at, sendTemplate };
    }
    const statuses = async () => (await db.select({ status: schema.appointments.status }).from(schema.appointments)).map((r) => r.status);

    test("cierre anticipado bloquea nuevas reservas y todas las sillas, permite terminar y expira", async () => {
      const { EarlyClosureUseCase } = await import("@/application/use-cases/agenda/early-closure");
      const { bot } = world();
      const station = new DrizzleStationRepository(db);
      const actor = { staffId: BARBER, role: "STAFF", tokenVersion: 1 } as const;
      const other = { staffId: OTHER_BARBER, role: "STAFF", tokenVersion: 1 } as const;
      await db.insert(schema.barbers).values({ id: OTHER_BARBER, name: "Barbero B" });
      await deps.schedule.saveBusinessHours(2, [{ openMinute: 600, closeMinute: 720 }]);
      const future = await book(utc("16:00"));
      const now = utc("15:10");
      const closure = new EarlyClosureUseCase({ ...deps, schedule: new DrizzleScheduleRepository(db), now: () => now });
      expect(await closure.countPending()).toBe(1);
      const walk = { action: "walk-in", staffId: BARBER, serviceId: CORTE } as const;
      expect(await station.operate(actor, walk, () => now)).toBe("ok");
      const [live] = await db.select().from(schema.appointments).where(eq(schema.appointments.status, "IN_PROGRESS"));
      await Promise.all([closure.setClosed(true), closure.setClosed(true)]);
      expect((await deps.schedule.findBlocksFrom(now)).filter((b) => b.reason === "Cierre anticipado")).toHaveLength(1);
      expect(await closure.status()).toEqual({ closed: true, reopening: "mañana a las 10:00" });
      const result = await bot.executeTool({
        name: "consultar_huecos_dinamicos", arguments: { barberId: BARBER, serviceIds: [CORTE], date: DATE },
      }, { verifiedPhone: "51900000077", now });
      expect(result).toMatchObject({ ok: true, data: { closedToday: true, slots: [], alternatives: { nextFree: { date: "2026-11-03" } } } });
      await expect(book(utc("15:45"), "900000005")).rejects.toThrow();
      await expect(station.operate(other, { ...walk, staffId: OTHER_BARBER }, () => now)).rejects.toThrow();
      expect(await station.operate(actor, { action: "finish", staffId: BARBER, appointmentId: live.id }, () => utc("15:15"))).toBe("ok");
      await expect(station.operate(actor, walk, () => utc("15:16"))).rejects.toThrow();
      expect((await deps.appointments.findById(future.id))?.status).toBe(future.status);
      expect(await closure.status(new Date("2026-11-03T00:00:00-05:00"))).toEqual({ closed: false, reopening: null });
      await closure.setClosed(false);
      expect(await closure.status()).toEqual({ closed: false, reopening: null });
      expect(await station.operate(other, { ...walk, staffId: OTHER_BARBER }, () => now)).toBe("ok");
    });

    test("Al paso reserva una sola silla, toma el precio de BD y libera temprano la hora del bot", async () => {
      await deps.schedule.saveBusinessHours(1, [{ openMinute: 540, closeMinute: 720 }]);
      const { bot } = world();
      const station = new DrizzleStationRepository(db);
      const actor = { staffId: BARBER, role: "STAFF", tokenVersion: 1 } as const;
      const startedAt = new Date(`${DATE}T14:45:23Z`);
      const completedAt = utc("14:50");
      const turn = { action: "walk-in", staffId: BARBER, serviceId: CORTE } as const;
      const query = (now: Date) => bot.executeTool({
        name: "consultar_huecos_dinamicos", arguments: { barberId: BARBER, date: DATE, serviceIds: [CORTE], time: "10:00" },
      }, { verifiedPhone: "51900000077", now });

      expect(await query(startedAt)).toMatchObject({ ok: true, data: { slots: [expect.objectContaining({ time: "10:00" }), expect.anything(), expect.anything()] } });
      const starts = await Promise.all([station.operate(actor, turn, () => startedAt), station.operate(actor, turn, () => startedAt)]);
      expect(starts.sort()).toEqual(["conflict", "ok"]);
      const [row] = await db.select().from(schema.appointments);
      expect(row).toMatchObject({
        status: "IN_PROGRESS", source: "WALK_IN", customerName: "Cliente al paso", startsAt: utc("14:45"),
        endsAt: utc("15:15"), startedAt, createdByStaffId: BARBER,
      });
      const [line] = await db.select().from(schema.appointmentServices);
      expect(line).toMatchObject({ serviceId: CORTE, priceCents: 3000, durationMinutes: 30 });
      expect(JSON.stringify(await query(startedAt))).not.toContain('"time":"10:00"');
      const finish = { action: "finish", staffId: BARBER, appointmentId: row.id } as const;
      expect(await station.operate(actor, finish, () => completedAt)).toBe("ok");
      expect(await station.operate(actor, finish, () => completedAt)).toBe("conflict");
      const [finished] = await db.select().from(schema.appointments);
      expect(finished).toMatchObject({ status: "COMPLETED", completedAt, completedByStaffId: BARBER, shortDurationFlag: true });
      expect(JSON.stringify(await query(completedAt))).toContain('"time":"10:00"');
    });

    test("Al paso respeta cambios de Horarios en vivo, bloqueos y permite terminar después del cierre", async () => {
      const station = new DrizzleStationRepository(db);
      const actor = { staffId: BARBER, role: "STAFF", tokenVersion: 1 } as const;
      const turn = { action: "walk-in", staffId: BARBER, serviceId: CORTE } as const;
      const now = utc("15:30"); // Lunes 10:30 en Lima
      await deps.schedule.saveBusinessHours(1, []);
      await expect(station.operate(actor, turn, () => now)).rejects.toMatchObject({
        code: "OUTSIDE_BUSINESS_HOURS", message: "Cerrado hoy",
      });
      await deps.schedule.saveBusinessHours(1, [{ openMinute: 600, closeMinute: 659 }]);
      const block = crypto.randomUUID();
      await deps.schedule.addBlock({ id: block, barberId: null, reason: null, slot: TimeSlot.create(utc("15:00"), utc("16:00")) });
      await expect(station.operate(actor, turn, () => now)).rejects.toMatchObject({ code: "OUTSIDE_BUSINESS_HOURS" });
      await deps.schedule.removeBlock(block);
      const personalBlock = crypto.randomUUID();
      await deps.schedule.addBlock({ id: personalBlock, barberId: BARBER, reason: null, slot: TimeSlot.create(utc("15:00"), utc("15:45")) });
      await expect(station.operate(actor, turn, () => now)).rejects.toMatchObject({
        code: "OUTSIDE_BUSINESS_HOURS", nextOpeningLabel: "Abre hoy a las 10:45",
      });
      expect(await statuses()).toEqual([]);
      await deps.schedule.removeBlock(personalBlock);
      expect(await station.operate(actor, turn, () => now)).toBe("no-time");
      await deps.schedule.saveBusinessHours(1, [{ openMinute: 600, closeMinute: 680 }]);
      expect(await station.operate(actor, turn, () => now)).toBe("ok");
      const [live] = await db.select().from(schema.appointments);
      await deps.schedule.saveBusinessHours(1, []);
      expect(await station.operate(actor, { action: "finish", staffId: BARBER, appointmentId: live.id }, () => utc("15:45"))).toBe("ok");
      expect(await statuses()).toEqual(["COMPLETED"]);
    });

    test("el horario propio bloquea Al paso y el bot solo para el profesional configurado", async () => {
      await db.insert(schema.barbers).values({ id: OTHER_BARBER, name: "Barbero B" });
      const schedule = new DrizzleScheduleRepository(db);
      await schedule.saveBusinessHours(1, [{ openMinute: 600, closeMinute: 1080 }]);
      const week = Array.from({ length: 7 }, (_, day) => day === 1 ? [{ openMinute: 720, closeMinute: 1080 }] : []);
      await schedule.saveOwnWeeklyHours(BARBER, week);
      expect(await schedule.findOwnWeeklyHours(BARBER)).toEqual(week);
      const { bot } = world();
      const now = utc("15:00");
      const query = (barberId: string) => bot.executeTool({
        name: "consultar_huecos_dinamicos", arguments: { barberId, date: DATE, serviceIds: [CORTE], time: "10:30" },
      }, { verifiedPhone: "51900000077", now });
      const requested = await query(BARBER);
      expect(requested).toMatchObject({ ok: true, data: {
        requestedBarberId: BARBER, requestedTimeAvailable: false,
        slots: [{ time: "12:00" }],
        alternatives: { otherBarbers: [expect.objectContaining({
          barberId: OTHER_BARBER, requiresProfessionalConfirmation: true,
          slots: expect.arrayContaining([expect.objectContaining({ time: "10:30" })]),
        })] },
      } });
      expect(await query(OTHER_BARBER)).toMatchObject({ ok: true, data: {
        requestedBarberId: OTHER_BARBER, requestedTimeAvailable: true,
        slots: expect.arrayContaining([expect.objectContaining({ time: "10:30" })]),
      } });
      await expect(book(utc("15:30"))).rejects.toBeInstanceOf(SlotUnavailableError);
      const station = new DrizzleStationRepository(db);
      const turn = (staffId: string) => ({ action: "walk-in", staffId, serviceId: CORTE } as const);
      const actor = (staffId: string) => ({ staffId, role: "STAFF", tokenVersion: 1 } as const);
      await expect(station.operate(actor(BARBER), turn(BARBER), () => utc("15:30"))).rejects.toMatchObject({ code: "OUTSIDE_BUSINESS_HOURS" });
      expect(await station.operate(actor(OTHER_BARBER), turn(OTHER_BARBER), () => utc("15:30"))).toBe("ok");
      await schedule.saveOwnWeeklyHours(BARBER, null);
      expect(await schedule.findOwnWeeklyHours(BARBER)).toBeNull();
      expect(await station.operate(actor(BARBER), turn(BARBER), () => utc("15:30"))).toBe("ok");
    });

    test("sentar conserva la cita, el cron respeta la atención en curso y otro profesional no la termina", async () => {
      const { at } = world();
      const station = new DrizzleStationRepository(db);
      const appointment = await book(utc("15:00"));
      await db.insert(schema.barbers).values({ id: OTHER_BARBER, name: "Barbero B" });
      const actor = { staffId: BARBER, role: "STAFF", tokenVersion: 1 } as const;
      const startedAt = utc("14:50");
      const completedAt = utc("15:15");
      const turn = { action: "seat", staffId: BARBER, appointmentId: appointment.id } as const;
      expect(await station.operate(actor, turn, () => startedAt)).toBe("ok");
      expect(await at("15:10")).toMatchObject({ completed: 0 });
      expect(await deps.appointments.findById(appointment.id)).toMatchObject({ status: "IN_PROGRESS", startedAt });
      const finish = { ...turn, action: "finish" } as const;
      expect(await station.operate({ ...actor, staffId: OTHER_BARBER }, finish, () => completedAt)).toBe("forbidden");
      expect(await station.operate(actor, finish, () => completedAt)).toBe("ok");
      const [row] = await db.select().from(schema.appointments);
      expect(row).toMatchObject({ id: appointment.id, status: "COMPLETED", completedAt, shortDurationFlag: false });
    });

    test("una reserva del asistente con 2 h o más entra en el ciclo: -35, -15 y 0 min, sin repetir el aviso", async () => {
      const { bot, at, sendTemplate } = world();
      const booked = await bot.executeTool(
        {
          name: "reservar_cita",
          arguments: { customerName: "Cliente Bot", serviceIds: [CORTE], barberId: BARBER, startTime: "2026-11-02T10:00:00-05:00" },
        },
        { verifiedPhone: "51900000077", now: NOW },
      );
      expect(booked).toMatchObject({ ok: true, data: { appointment: { status: "PENDING" } } });

      // 10:00 en Lima = 15:00 UTC. Correr el ciclo dos veces en el mismo minuto, o cada minuto, no repite el aviso.
      expect(await at("14:30")).toEqual({ reminded: 1, atRisk: 0, expired: 0, completed: 0, failed: 0 });
      expect(await at("14:30")).toEqual({ reminded: 0, atRisk: 0, expired: 0, completed: 0, failed: 0 });
      expect(await at("14:31")).toMatchObject({ reminded: 0 });
      expect(sendTemplate).toHaveBeenCalledTimes(1);
      expect(sendTemplate).toHaveBeenCalledWith("51900000077", "recordatorio_cita", expect.any(Array), [
        expect.stringMatching(/^Confirmo mi cita [A-Z]{3}\d{3}$/),
        expect.stringMatching(/^Cancelar [A-Z]{3}\d{3}$/),
      ]);
      const [{ sentAt }] = await db.select({ sentAt: schema.appointments.reminderSentAt }).from(schema.appointments);
      expect(sentAt).toEqual(utc("14:30"));

      expect(await at("14:45")).toMatchObject({ atRisk: 1 });
      expect(await statuses()).toEqual(["AT_RISK"]);
      expect(await at("15:00")).toMatchObject({ expired: 1 });
      expect(await statuses()).toEqual(["EXPIRED"]);
    });

    test("el cron completa las pendientes y confirmadas al terminar, sin tocar canceladas ni ausentes", async () => {
      const { at } = world();
      await deps.schedule.saveBusinessHours(1, [{ openMinute: 600, closeMinute: 780 }]);
      const pending = await book(utc("15:00"));
      await new DrizzleConfirmationRepository(db).save({ appointmentId: pending.id, code: "KRT482", confirmBy: utc("14:45") });
      const confirmed = await book(utc("16:00"), "900000002");
      await deps.appointments.updateStatus(confirmed.changeStatus(AppointmentStatus.CONFIRMED), AppointmentStatus.PENDING);

      for (const status of [AppointmentStatus.CANCELLED, AppointmentStatus.NO_SHOW]) {
        const closed = await book(utc("16:30"), status === AppointmentStatus.CANCELLED ? "900000003" : "900000004");
        await deps.appointments.updateStatus(closed.changeStatus(status), AppointmentStatus.PENDING);
      }
      expect(await at("16:29")).toMatchObject({ completed: 1 });
      expect((await statuses()).sort()).toEqual(["CANCELLED", "COMPLETED", "CONFIRMED", "NO_SHOW"]);
      expect(await at("16:50")).toMatchObject({ completed: 1 });
      expect((await statuses()).sort()).toEqual(["CANCELLED", "COMPLETED", "COMPLETED", "NO_SHOW"]);
      expect(await at("17:30")).toMatchObject({ completed: 0 });
    });

    test("el bot lee Horarios en cada consulta y separa alternativas al ocupar una silla con WALK_IN", async () => {
      await db.insert(schema.barbers).values({ id: OTHER_BARBER, name: "Profesional alternativo" });
      const spaId = crypto.randomUUID();
      await db.insert(schema.barbers).values({ id: spaId, name: "Profesional Spa", areas: ["spa", "barberia"] });
      const { bot } = world();
      const station = new DrizzleStationRepository(db);
      const actor = { staffId: BARBER, role: "STAFF", tokenVersion: 1 } as const;
      const now = utc("15:10");
      const query = (at: Date) => bot.executeTool({
        name: "consultar_huecos_dinamicos", arguments: { barberId: BARBER, serviceIds: [CORTE], date: DATE, time: "10:30" },
      }, { verifiedPhone: "51900000077", now: at });

      await deps.schedule.saveBusinessHours(1, []);
      expect(await query(now)).toMatchObject({ ok: true, data: { slots: [], requestedTimeAvailable: false } });
      await deps.schedule.saveBusinessHours(1, [{ openMinute: 600, closeMinute: 720 }]);
      expect(await query(now)).toMatchObject({ ok: true, data: { requestedTimeAvailable: true } });
      expect(await station.operate(actor, { action: "walk-in", staffId: BARBER, serviceId: CORTE }, () => now)).toBe("ok");
      const occupied = await query(now);
      expect(occupied).toMatchObject({ ok: true, data: { requestedTimeAvailable: false, alternatives: { otherBarbers: [
        { barberId: OTHER_BARBER, requiresProfessionalConfirmation: true, slots: expect.arrayContaining([expect.objectContaining({ time: "10:30" })]) },
      ] } } });
      const [live] = await db.select().from(schema.appointments);
      expect(await station.operate(actor, { action: "finish", staffId: BARBER, appointmentId: live.id }, () => utc("15:20"))).toBe("ok");
      expect(await query(utc("15:20"))).toMatchObject({ ok: true, data: { requestedTimeAvailable: true } });
    });
  });
});
