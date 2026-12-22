import { and, count, eq, gt, gte, inArray, lt, sql, sum } from "drizzle-orm";
import type { IStationRepository, StationCommand, StationResult } from "@/application/ports/repositories/station-repository";
import { loadBusinessHoursStatus } from "@/application/use-cases/agenda/station-business-hours";
import { canOperateStation, canSeat, isShortService, WAITING_FOR_CHAIR } from "@/core/entities/station";
import type { StaffSession } from "@/core/entities/staff-access";
import { CONSULTATION_CUT_ID } from "@/core/entities/catalog";
import { MINUTE_MS, TimeSlot } from "@/core/entities/time-slot";
import { OutsideBusinessHoursError } from "@/core/errors/domain-errors";
import type { Db } from "../client";
import { appointments, appointmentServices, barbers, customers, services } from "../schema";
import { isOverlapViolation, lockBarber } from "./appointment-repository";
import { scheduleQueries } from "./schedule-repository";
import { waitingQueue } from "../queue-schema";
import { lockWaitingQueue, nextWaiting } from "./queue-repository";

type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
const stationFields = {
  id: barbers.id, active: barbers.active, tokenVersion: barbers.tokenVersion, role: barbers.role, area: barbers.area,
};

export class DrizzleStationRepository implements IStationRepository {
  constructor(private readonly db: Db) {}

  async shortAppointments(ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.db.select({ id: appointments.id }).from(appointments)
      .where(and(inArray(appointments.id, ids), eq(appointments.shortDurationFlag, true)));
    return new Set(rows.map(({ id }) => id));
  }

  async countCompleted(staffId: string, range: TimeSlot): Promise<number> {
    const [row] = await this.db.select({ total: count() }).from(appointments)
      .where(and(eq(appointments.barberId, staffId), eq(appointments.status, "COMPLETED"),
        gte(appointments.completedAt, range.start), lt(appointments.completedAt, range.end)));
    return row.total;
  }

  async operate(actor: StaffSession, command: StationCommand, clock: () => Date): Promise<StationResult> {
    if (!canOperateStation(actor, command.staffId) && !(actor.role === "OWNER" && ["seat-queue", "define-service", "finish"].includes(command.action))) return "forbidden";
    try {
      return await this.db.transaction(async (tx) => {
        await lockBarber(tx, command.staffId);
        // El dueño se bloquea primero, igual que cuando administra otro perfil.
        const loadProfile = (id: string) => tx.select(stationFields).from(barbers).where(eq(barbers.id, id)).for("share");
        const [account] = await loadProfile(actor.staffId);
        if (!account?.active || account.tokenVersion !== actor.tokenVersion || account.role !== actor.role) return "forbidden";
        const [station] = actor.staffId === command.staffId ? [account] : await loadProfile(command.staffId);
        if (!station?.active) return "not-found";
        // Una edición de Horarios no puede cambiar la decisión entre lectura y alta.
        // Solo se bloquea para iniciar un walk-in; terminar una atención no depende de Horarios.
        if (command.action === "walk-in" || command.action === "seat-queue") await tx.execute(sql`LOCK TABLE business_hours, staff_weekly_hours, schedule_blocks IN SHARE MODE`);
        const now = clock();
        const scope = eq(appointments.barberId, station.id);
        const [occupied] = await tx.select().from(appointments)
          .where(and(scope, eq(appointments.status, "IN_PROGRESS")));
        if (command.action === "finish" || command.action === "define-service") {
          if (!canOperateStation(actor, station.id) && !(occupied?.source === "WALK_IN" && occupied.groupId)) return "forbidden";
          if (!occupied || occupied.id !== command.appointmentId || !occupied.startedAt || now < occupied.startedAt) return "conflict";
          if (occupied.isServicePendingDefinition || command.action === "define-service") {
            if (!command.serviceId) return "conflict";
            const [service] = await tx.select().from(services).where(and(eq(services.id, command.serviceId),
              eq(services.active, true), eq(services.area, station.area === "SPA" ? "spa" : "barberia"))).for("share");
            if (!service || service.id === CONSULTATION_CUT_ID) return "not-found";
            await tx.delete(appointmentServices).where(eq(appointmentServices.appointmentId, occupied.id));
            await tx.insert(appointmentServices).values({ appointmentId: occupied.id, position: 0, serviceId: service.id,
              name: service.name, durationMinutes: service.durationMinutes, priceCents: service.priceCents });
            await tx.update(appointments).set({ isServicePendingDefinition: false,
              ...(command.action === "define-service" && { endsAt: new Date(occupied.startsAt.getTime() + service.durationMinutes * MINUTE_MS) }) })
              .where(eq(appointments.id, occupied.id));
            if (command.action === "define-service") return "ok";
          }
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
        if (command.action === "seat-queue") {
          await lockWaitingQueue(tx);
          const entry = await nextWaiting(tx, station.id, station.area);
          if (!entry || (command.waitingId && command.waitingId !== entry.id)) return "conflict";
          const hours = await loadBusinessHoursStatus(scheduleQueries(tx), station.id, now);
          if (!hours.isWithinBusinessHours) return "conflict";
          const start = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
          const slot = TimeSlot.ofMinutes(start, entry.durationMinutes);
          const [overlap] = await tx.select({ id: appointments.id }).from(appointments)
            .where(and(scope, inArray(appointments.status, WAITING_FOR_CHAIR),
              lt(appointments.startsAt, slot.end), gt(appointments.endsAt, slot.start))).limit(1);
          if (overlap) return "conflict";
          const [service] = entry.serviceId ? await tx.select().from(services)
            .where(and(eq(services.id, entry.serviceId), eq(services.active, true),
              eq(services.area, station.area === "SPA" ? "spa" : "barberia"))) : [];
          const customerId = crypto.randomUUID();
          const id = crypto.randomUUID();
          await tx.insert(customers).values({ id: customerId, name: entry.name, phone: null });
          await tx.insert(appointments).values({ id, barberId: station.id, customerId, customerName: entry.name,
            startsAt: slot.start, endsAt: slot.end, status: "IN_PROGRESS", source: "WALK_IN", startedAt: now,
            createdByStaffId: actor.staffId, groupId: entry.groupId, isServicePendingDefinition: !service });
          if (service) await tx.insert(appointmentServices).values({ appointmentId: id, position: 0, serviceId: service.id,
            name: service.name, durationMinutes: entry.durationMinutes, priceCents: service.priceCents });
          await tx.delete(waitingQueue).where(eq(waitingQueue.id, entry.id));
          return "ok";
        }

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

  private async walkIn(tx: Transaction, actor: StaffSession, station: Pick<typeof barbers.$inferSelect, "id" | "area">,
    command: Extract<StationCommand, { action: "walk-in" }>, now: Date): Promise<StationResult> {
    const hours = await loadBusinessHoursStatus(scheduleQueries(tx), station.id, now);
    if (!hours.isWithinBusinessHours) {
      throw new OutsideBusinessHoursError(hours.businessHoursMessage ?? "Cerrado hoy", hours.nextOpeningLabel);
    }
    if (command.serviceId === CONSULTATION_CUT_ID) return "not-found";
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


