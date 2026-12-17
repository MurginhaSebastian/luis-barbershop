import { and, eq, gt, inArray, lt, sum } from "drizzle-orm";
import type { IStationRepository, StationCommand, StationResult } from "@/application/ports/repositories/station-repository";
import { canOperateStation, canSeat, isShortService, WAITING_FOR_CHAIR } from "@/core/entities/station";
import type { StaffSession } from "@/core/entities/staff-access";
import { MINUTE_MS, TimeSlot } from "@/core/entities/time-slot";
import type { Db } from "../client";
import { appointments, appointmentServices, barbers, customers, services } from "../schema";
import { isOverlapViolation, lockBarber } from "./appointment-repository";

type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

export class DrizzleStationRepository implements IStationRepository {
  constructor(private readonly db: Db) {}

  async shortAppointments(ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.db.select({ id: appointments.id }).from(appointments)
      .where(and(inArray(appointments.id, ids), eq(appointments.shortDurationFlag, true)));
    return new Set(rows.map(({ id }) => id));
  }

  async operate(actor: StaffSession, command: StationCommand, clock: () => Date): Promise<StationResult> {
    if (!canOperateStation(actor, command.staffId)) return "forbidden";
    try {
      return await this.db.transaction(async (tx) => {
        await lockBarber(tx, command.staffId);
        // Bloquear ambos perfiles en el mismo orden también cuando un dueño opera otra silla.
        const profiles = await tx.select().from(barbers)
          .where(inArray(barbers.id, [actor.staffId, command.staffId])).orderBy(barbers.id).for("share");
        const account = profiles.find(({ id }) => id === actor.staffId);
        if (!account?.active || account.tokenVersion !== actor.tokenVersion || account.role !== actor.role) return "forbidden";
        const station = profiles.find(({ id }) => id === command.staffId);
        if (!station?.active) return "not-found";
        const now = clock();
        const scope = eq(appointments.barberId, station.id);
        const [occupied] = await tx.select().from(appointments)
          .where(and(scope, eq(appointments.status, "IN_PROGRESS")));
        if (command.action === "finish") {
          if (!occupied || occupied.id !== command.appointmentId || !occupied.startedAt || now < occupied.startedAt) return "conflict";
          const [estimate] = await tx.select({ minutes: sum(appointmentServices.durationMinutes) }).from(appointmentServices)
            .where(eq(appointmentServices.appointmentId, occupied.id));
          const duration = Number(estimate.minutes);
          await tx.update(appointments).set({
            status: "COMPLETED", completedAt: now, completedByStaffId: actor.staffId,
            shortDurationFlag: isShortService(occupied.startedAt, now, duration),
          }).where(eq(appointments.id, occupied.id));
          return "ok";
        }
        if (occupied) return "conflict";
        if (command.action === "walk-in") return this.walkIn(tx, actor, station, command, now);

        const [appointment] = await tx.select().from(appointments)
          .where(and(scope, eq(appointments.id, command.appointmentId)));
        if (!appointment) return "not-found";
        if (!canSeat(appointment.status, appointment.startsAt, appointment.endsAt, now)) return "conflict";
        await tx.update(appointments).set({ status: "IN_PROGRESS", startedAt: now }).where(eq(appointments.id, appointment.id));
        return "ok";
      });
    } catch (error) {
      if (isOverlapViolation(error)) return "conflict";
      throw error;
    }
  }

  private async walkIn(tx: Transaction, actor: StaffSession, station: typeof barbers.$inferSelect,
    command: Extract<StationCommand, { action: "walk-in" }>, now: Date): Promise<StationResult> {
    const [service] = await tx.select().from(services)
      .where(and(eq(services.id, command.serviceId), eq(services.active, true),
        eq(services.area, station.area === "SPA" ? "spa" : "barberia"))).for("share");
    if (!service) return "not-found";
    const start = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    const slot = TimeSlot.ofMinutes(start, service.durationMinutes);
    const [conflict] = await tx.select({ id: appointments.id }).from(appointments)
      .where(and(eq(appointments.barberId, station.id), inArray(appointments.status, WAITING_FOR_CHAIR),
        lt(appointments.startsAt, slot.end), gt(appointments.endsAt, slot.start))).limit(1);
    if (conflict) return "conflict";
    const customerId = crypto.randomUUID();
    const id = crypto.randomUUID();
    const customerName = command.customerName?.trim() || "Cliente al paso";
    await tx.insert(customers).values({ id: customerId, name: customerName, phone: `sin-celular:${customerId}` });
    await tx.insert(appointments).values({
      id, barberId: station.id, customerId, customerName, startsAt: slot.start, endsAt: slot.end,
      status: "IN_PROGRESS", source: "WALK_IN", startedAt: now, createdByStaffId: actor.staffId,
    });
    await tx.insert(appointmentServices).values({
      appointmentId: id, position: 0, serviceId: service.id, name: service.name,
      durationMinutes: service.durationMinutes, priceCents: service.priceCents,
    });
    return "ok";
  }
}
