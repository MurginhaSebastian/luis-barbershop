import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { Appointment, AppointmentStatus } from "@/core/entities/appointment";
import type { StaffSession } from "@/core/entities/staff-access";
import { TimeSlot } from "@/core/entities/time-slot";
import { addDays, shopDateOf, shopInstant } from "@/core/scheduling/availability";
import type { Db } from "../client";
import * as schema from "../schema";
import { closeDueTurns, DrizzleAppointmentRepository } from "./appointment-repository";
import { DrizzleQueueRepository } from "./queue-repository";
import { DrizzleStationRepository } from "./station-repository";
import { DrizzleOwnerAlertRepository } from "./owner-alert-repository";
import { projectStationCapacity } from "./queue-projection";

try { process.loadEnvFile(); } catch {}
const baseUrl = process.env.DATABASE_URL;
if (baseUrl && !["localhost", "127.0.0.1", "[::1]"].includes(new URL(baseUrl).hostname)) throw new Error("Las pruebas requieren PostgreSQL local.");
const database = "barbershop_operations_test";
const owner = "00000000-0000-4000-8000-000000000001";
const barber = "00000000-0000-4000-8000-000000000002";
const spa = "00000000-0000-4000-8000-000000000003";
const classic = "00000000-0000-4000-8000-000000000004";
const longer = "00000000-0000-4000-8000-000000000005";
const shortSpa = "00000000-0000-4000-8000-000000000006";
const actor: StaffSession = { staffId: owner, role: "OWNER", tokenVersion: 1 };
const day = "2026-12-22";
let db: Db;

beforeAll(async () => {
  if (!baseUrl) return;
  const admin = new Client({ connectionString: baseUrl });
  await admin.connect();
  const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [database]);
  if (!rowCount) await admin.query(`CREATE DATABASE ${database}`);
  await admin.end();
  const url = new URL(baseUrl);
  url.pathname = `/${database}`;
  db = drizzle(url.toString(), { schema });
  await migrate(db, { migrationsFolder: "src/infrastructure/db/migrations" });
  await db.transaction(async tx => {
    await tx.execute(sql`ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_append_only`);
    await tx.execute(sql`TRUNCATE barbers, services, business_hours, daily_turns CASCADE`);
    await tx.execute(sql`ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_append_only`);
  });
  await db.insert(schema.barbers).values([
    { id: owner, name: "Dueño", isOwner: true, active: true },
    { id: barber, name: "Barbero", active: true },
    { id: spa, name: "SPA", active: true, areas: ["spa"] },
  ]);
  await db.insert(schema.services).values([
    { id: classic, name: "Clásico", durationMinutes: 30, priceCents: 3000 },
    { id: longer, name: "Degradado + Barba", durationMinutes: 80, priceCents: 4500 },
    { id: shortSpa, name: "Manicure", durationMinutes: 25, priceCents: 2500, area: "spa" },
  ]);
  await db.insert(schema.businessHours).values(Array.from({ length: 7 }, (_, weekday) => ({ weekday, openMinute: 600, closeMinute: 1260 })));
});

beforeEach(async () => {
  if (db) await db.execute(sql`TRUNCATE owner_alert_reviews, capacity_restrictions, waiting_queue, appointments, daily_turns, customers, schedule_blocks, staff_weekly_hours CASCADE`);
});

afterAll(async () => { await db?.$client.end(); });

test.skipIf(!baseUrl)("cierre efectivo limita la cola y el al paso pero conserva los turnos existentes", async () => {
  const queue = new DrizzleQueueRepository(db);
  const stations = new DrizzleStationRepository(db);
  const start = shopInstant(day, 18 * 60);
  expect(await stations.operate(actor, { action: "walk-in", staffId: barber, serviceId: classic }, () => start)).toBe("ok");
  const input = { area: "BARBERIA" as const, staffId: barber, quantity: 1 };
  expect(await queue.add(actor, { ...input, quantity: 3 }, start)).toBe("ok");
  const capacity = await projectStationCapacity(db, start);
  expect(capacity.get(barber)?.effectiveCloseTime).toEqual(shopInstant(day, 21 * 60));
  expect(capacity.get(barber)?.projectedStart).toEqual(shopInstant(day, 20 * 60 + 45));
  expect(await queue.add(actor, input, start)).toBe("no-time");
  const first = (await queue.list())[0];
  expect(await queue.change(actor, first.id, { action: "define-service", serviceId: longer }, start)).toBe("no-time");
  const [live] = await db.select().from(schema.appointments);
  const finishedAt = shopInstant(day, 20 * 60 + 40);
  expect(await stations.operate(actor, { action: "finish", staffId: barber, appointmentId: live.id }, () => finishedAt)).toBe("conflict");
  expect(await stations.operate(actor, { action: "walk-in", staffId: barber }, () => finishedAt)).toBe("no-time");
  expect(await stations.operate(actor, { action: "seat-queue", staffId: barber }, () => finishedAt)).toBe("ok");
});

test.skipIf(!baseUrl)("autocierre de servicio real libera la silla al minuto estimado", async () => {
  const stations = new DrizzleStationRepository(db);
  const start = shopInstant(day, 600);
  expect(await stations.operate(actor, { action: "walk-in", staffId: barber, serviceId: classic }, () => start)).toBe("ok");
  expect(await closeDueTurns(db, shopInstant(day, 629))).toBe(0);
  expect(await closeDueTurns(db, shopInstant(day, 630))).toBe(1);
  const [closed] = await db.select().from(schema.appointments);
  expect(closed).toMatchObject({ status: "COMPLETED", completedAt: shopInstant(day, 630), autoClosed: true, needsServiceAssignment: false });
  expect(await closeDueTurns(db, shopInstant(day, 631))).toBe(0);
  expect(await stations.operate(actor, { action: "walk-in", staffId: barber, serviceId: classic }, () => shopInstant(day, 630))).toBe("ok");
});

test.skipIf(!baseUrl)("Por definir libera la silla a los 45 minutos y permite asignar servicio posteriormente", async () => {
  const stations = new DrizzleStationRepository(db);
  const start = shopInstant(day, 600);
  expect(await stations.operate(actor, { action: "walk-in", staffId: barber }, () => start)).toBe("ok");
  expect(await closeDueTurns(db, shopInstant(day, 644))).toBe(0);
  expect(await closeDueTurns(db, shopInstant(day, 645))).toBe(1);
  const [closed] = await db.select().from(schema.appointments);
  expect(closed).toMatchObject({ status: "COMPLETED", completedAt: shopInstant(day, 645), autoClosed: true, needsServiceAssignment: true });
  expect(await db.select().from(schema.appointmentServices)).toEqual([]);
  const staff: StaffSession = { staffId: barber, role: "STAFF", tokenVersion: 1 };
  expect(await stations.operate(staff, { action: "assign-service", staffId: barber, appointmentId: closed.id, serviceId: classic }, () => shopInstant(day, 660))).toBe("ok");
  const stored = await new DrizzleAppointmentRepository(db).findById(closed.id);
  expect(stored).toMatchObject({ autoClosed: true, needsServiceAssignment: false, isServicePendingDefinition: false, completedAt: shopInstant(day, 645), totalCents: 3000 });
});

test.skipIf(!baseUrl)("barrido del cierre libera también un turno pendiente prorrogado", async () => {
  const stations = new DrizzleStationRepository(db);
  expect(await stations.operate(actor, { action: "walk-in", staffId: barber }, () => shopInstant(day, 20 * 60))).toBe("ok");
  const [live] = await db.select().from(schema.appointments);
  expect(await stations.operate(actor, { action: "extend", staffId: barber, appointmentId: live.id }, () => shopInstant(day, 20 * 60 + 44))).toBe("ok");
  expect(await closeDueTurns(db, shopInstant(day, 20 * 60 + 59))).toBe(0);
  expect(await closeDueTurns(db, shopInstant(day, 21 * 60))).toBe(1);
  const [closed] = await db.select().from(schema.appointments);
  expect(closed).toMatchObject({ autoClosed: true, needsServiceAssignment: true, completedAt: shopInstant(day, 21 * 60) });
  expect(await db.select().from(schema.appointmentServices)).toEqual([]);
});

test.skipIf(!baseUrl)("prorroga de 15 minutos respeta el barrido de las 21:00 y el cierre manual conserva la hora", async () => {
  const stations = new DrizzleStationRepository(db);
  const start = shopInstant(day, 20 * 60 + 20);
  expect(await stations.operate(actor, { action: "walk-in", staffId: barber, serviceId: classic }, () => start)).toBe("ok");
  const [live] = await db.select().from(schema.appointments);
  expect(await stations.operate(actor, { action: "extend", staffId: barber, appointmentId: live.id }, () => shopInstant(day, 20 * 60 + 45))).toBe("ok");
  expect(await closeDueTurns(db, shopInstant(day, 20 * 60 + 50))).toBe(0);
  expect(await new DrizzleAppointmentRepository(db).completeFinished(shopInstant(day, 21 * 60))).toBe(1);
  const [closed] = await db.select().from(schema.appointments);
  expect(closed).toMatchObject({ extensionMinutes: 15, autoClosed: true, completedAt: shopInstant(day, 21 * 60) });
  const next = addDays(day, 1);
  expect(await stations.operate(actor, { action: "walk-in", staffId: barber, serviceId: classic }, () => shopInstant(next, 600))).toBe("ok");
  const [manual] = await db.select().from(schema.appointments).where(sql`${schema.appointments.status} = 'IN_PROGRESS'`);
  expect(await stations.operate(actor, { action: "finish", staffId: barber, appointmentId: manual.id }, () => shopInstant(next, 615))).toBe("ok");
  expect(await new DrizzleAppointmentRepository(db).findById(manual.id)).toMatchObject({ autoClosed: false, completedAt: shopInstant(next, 615) });
});

test.skipIf(!baseUrl)("SPA mantiene su servicio de 25 min en cola, capacidad y atención en silla", async () => {
  const queue = new DrizzleQueueRepository(db);
  const stations = new DrizzleStationRepository(db);
  const now = shopInstant(day, 20 * 60 + 35);
  expect(await queue.add(actor, { staffId: spa, area: "SPA", quantity: 1, serviceId: shortSpa }, now)).toBe("ok");
  expect((await queue.list())[0]?.durationMinutes).toBe(25);
  const before = await projectStationCapacity(db, now);
  expect(before.get(spa)?.projectedStart).toEqual(shopInstant(day, 21 * 60));
  expect(await queue.add(actor, { staffId: spa, area: "SPA", quantity: 1, serviceId: shortSpa }, now)).toBe("no-time");
  expect(await stations.operate(actor, { action: "seat-queue", staffId: spa }, () => now)).toBe("ok");
  const [appointment] = await db.select().from(schema.appointments);
  expect(appointment.endsAt).toEqual(shopInstant(day, 21 * 60));
});

test.skipIf(!baseUrl)("la numeración es consecutiva, independiente por área, estable al mover y sentar y no se reutiliza", async () => {
  const queue = new DrizzleQueueRepository(db);
  const stations = new DrizzleStationRepository(db);
  const start = shopInstant(day, 10 * 60);
  expect(await Promise.all([
    queue.add(actor, { area: "BARBERIA", staffId: owner, quantity: 2 }, start),
    queue.add(actor, { area: "BARBERIA", staffId: barber, quantity: 1 }, start),
    queue.add(actor, { area: "SPA", staffId: spa, quantity: 1 }, start),
  ])).toEqual(["ok", "ok", "ok"]);
  const entries = await queue.list();
  expect(entries.filter((entry) => entry.area === "BARBERIA").map((entry) => entry.dailyTurnNumber).sort()).toEqual([1, 2, 3]);
  expect(entries.find((entry) => entry.area === "SPA")?.dailyTurnNumber).toBe(1);
  const first = entries.find((entry) => entry.staffId === owner)!;
  const other = entries.find((entry) => entry.staffId === barber)!;
  expect(await queue.change(actor, other.id, { action: "move", staffId: owner }, start)).toBe("ok");
  expect((await queue.list()).find((entry) => entry.id === other.id)?.dailyTurnNumber).toBe(other.dailyTurnNumber);
  const next = (await queue.list()).find((entry) => entry.staffId === owner)!;
  expect(await stations.operate(actor, { action: "seat-queue", staffId: owner }, () => start)).toBe("ok");
  const [seated] = await db.select().from(schema.appointments);
  expect(seated).toMatchObject({ dailyTurnNumber: next.dailyTurnNumber, turnDate: day, customerName: `En atención · Turno #${next.dailyTurnNumber}` });
  const pending = (await queue.list()).find((entry) => entry.id !== first.id && entry.area === "BARBERIA")!;
  expect(await queue.change(actor, pending.id, { action: "remove" }, start)).toBe("ok");
  expect(await queue.add(actor, { area: "BARBERIA", staffId: barber, quantity: 1 }, start)).toBe("ok");
  expect((await queue.list()).some((entry) => entry.dailyTurnNumber === 4)).toBe(true);
  expect(await queue.add(actor, { area: "SPA", staffId: spa, quantity: 1 }, shopInstant(addDays(day, 1), 600))).toBe("ok");
  expect((await queue.list()).some((entry) => entry.area === "SPA" && entry.turnDate === addDays(day, 1) && entry.dailyTurnNumber === 1)).toBe(true);
});

test.skipIf(!baseUrl)("un servicio nuevo recalcula la espera y la distribución general usa solo capacidad real del área", async () => {
  const queue = new DrizzleQueueRepository(db);
  const start = shopInstant(day, 18 * 60 + 30);
  expect(await queue.add(actor, { area: "BARBERIA", staffId: barber, quantity: 1 }, start)).toBe("ok");
  const first = (await queue.list())[0];
  expect(await queue.change(actor, first.id, { action: "define-service", serviceId: longer }, start)).toBe("ok");
  expect((await queue.list())[0]).toMatchObject({ durationMinutes: 80, serviceId: longer, isServicePendingDefinition: false });
  expect(await queue.add(actor, { area: "BARBERIA", staffId: null, quantity: 4 }, start)).toBe("ok");
  expect(await queue.add(actor, { area: "BARBERIA", staffId: null, quantity: 1 }, start)).toBe("no-time");
});

test.skipIf(!baseUrl)("la reserva transaccional individual y grupal no puede continuar después del cierre", async () => {
  const repository = new DrizzleAppointmentRepository(db);
  const date = addDays(shopDateOf(new Date()), 3);
  const customer = { id: crypto.randomUUID(), name: "Familia", phone: null };
  const member = (minute: number, groupId?: string) => Appointment.restore({
    id: crypto.randomUUID(), barberId: barber, customerId: customer.id, customerName: customer.name,
    slot: TimeSlot.ofMinutes(shopInstant(date, minute), 50), status: AppointmentStatus.CONFIRMED,
    source: "PANEL", groupId, services: [], products: [], isServicePendingDefinition: true,
  });
  const groupId = crypto.randomUUID();
  await expect(repository.saveMany([{ appointment: member(1210, groupId) }, { appointment: member(1260, groupId) }], customer)).rejects.toThrow();
  await expect(repository.saveMany([{ appointment: member(1240) }], customer)).rejects.toThrow();
  expect(await db.select().from(schema.appointments)).toHaveLength(0);
  expect(await repository.saveMany([{ appointment: member(1210) }], customer)).toHaveLength(1);
});

test.skipIf(!baseUrl)("una cita anterior al cierre reduce la capacidad de espera sin desplazarla", async () => {
  const queue = new DrizzleQueueRepository(db);
  const now = shopInstant(day, 18 * 60);
  const customer = { id: crypto.randomUUID(), name: "Reserva confirmada", phone: null };
  await db.insert(schema.customers).values(customer);
  await db.insert(schema.appointments).values({ id: crypto.randomUUID(), customerId: customer.id, customerName: customer.name,
    barberId: barber, startsAt: shopInstant(day, 19 * 60), endsAt: shopInstant(day, 19 * 60 + 45), status: "CONFIRMED", source: "PANEL" });
  const input = { staffId: barber, area: "BARBERIA" as const, quantity: 1 };
  expect(await queue.add(actor, input, now)).toBe("ok");
  expect(await queue.add(actor, input, now)).toBe("no-time");
  const projected = (await projectStationCapacity(db, now)).get(barber);
  expect(projected?.effectiveCloseTime).toEqual(shopInstant(day, 21 * 60));
  expect(projected?.availableUntil).toEqual(shopInstant(day, 19 * 60));
});

test.skipIf(!baseUrl)("la revisión de un reporte con precisión de PostgreSQL persiste y exige OWNER", async () => {
  const stations = new DrizzleStationRepository(db);
  const alerts = new DrizzleOwnerAlertRepository(db);
  const staff: StaffSession = { staffId: barber, role: "STAFF", tokenVersion: 1 };
  const now = shopInstant(day, 10 * 60);
  expect(await stations.operate(staff, { action: "walk-in", staffId: barber }, () => now)).toBe("ok");
  const [cut] = await db.select().from(schema.appointments);
  expect(await stations.operate(staff, { action: "report-error", staffId: barber, appointmentId: cut.id, reason: "Duplicado" }, () => now)).toBe("ok");
  await db.execute(sql`UPDATE appointments SET error_reported_at = TIMESTAMPTZ '2026-12-22 15:00:00.123456+00' WHERE id = ${cut.id}`);
  const [alert] = await alerts.list(actor);
  expect(alert).toMatchObject({ kind: "report", reason: "Duplicado", eventAt: new Date("2026-12-22T15:00:00.123Z") });
  expect(await alerts.review(staff, alert.kind, alert.subjectId, alert.eventAt)).toBe(false);
  expect(await alerts.review(actor, alert.kind, alert.subjectId, alert.eventAt)).toBe(true);
  expect(await alerts.list(actor)).toEqual([]);
  expect(await db.select().from(schema.ownerAlertReviews)).toHaveLength(1);
});
