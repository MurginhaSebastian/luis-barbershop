import { and, count, eq, gt, gte, inArray, lt, sql, sum } from "drizzle-orm";
import type { IStationRepository, StationAlert, StationCommand, StationResult } from "@/application/ports/repositories/station-repository";
import { loadBusinessHoursStatus } from "@/application/use-cases/agenda/station-business-hours";
import { canOperateStation, canSeat, isShortService, WAITING_FOR_CHAIR } from "@/core/entities/station";
import type { StaffSession } from "@/core/entities/staff-access";
import { CONSULTATION_CUT_ID, isPendingServiceName } from "@/core/entities/catalog";
import { MINUTE_MS, TimeSlot } from "@/core/entities/time-slot";
import { OutsideBusinessHoursError } from "@/core/errors/domain-errors";
import type { Db } from "../client";
import { appointments, appointmentServices, barbers, customers, services } from "../schema";
import { closeDueTurnForBarber, isOverlapViolation, lockBarber } from "./appointment-repository";
import { scheduleQueries } from "./schedule-repository";
import { waitingQueue } from "../queue-schema";
import { turnDeadline, TURN_EXTENSION_MINUTES } from "@/core/scheduling/turn-autoclose";
import { turnDurationMinutes } from "@/core/scheduling/turn-duration";
import { activeCapacityRestriction } from "./capacity-repository";
import { lockWaitingQueue, nextWaiting } from "./queue-repository";
import { canAccommodateQueue } from "@/core/scheduling/waiting-queue";
import { projectStationCapacity } from "./queue-projection";
import { reserveDailyTurns } from "./daily-turn-repository";

type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
const stationFields = {
  id: barbers.id, active: barbers.active, tokenVersion: barbers.tokenVersion, role: barbers.role, area: barbers.area, allowStaffVoidActiveCut: barbers.allowStaffVoidActiveCut,
};

export class DrizzleStationRepository implements IStationRepository {
  constructor(private readonly db: Db) {}

  async ownerAlerts(ids: string[]): Promise<Map<string, StationAlert>> {
    if (!ids.length) return new Map();
    const rows = await this.db.select({ id: appointments.id, ownerAlertAt: appointments.ownerAlertAt, errorReportedAt: appointments.errorReportedAt,
      errorReportReason: appointments.errorReportReason, voidedReason: appointments.voidedReason }).from(appointments).where(inArray(appointments.id, ids));
    return new Map(rows.map(({ id, ...alert }) => [id, alert]));
  }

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
    if (!canOperateStation(actor, command.staffId)) return "forbidden";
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
        await closeDueTurnForBarber(tx, station.id, now);
        const [occupied] = await tx.select().from(appointments)
          .where(and(scope, eq(appointments.status, "IN_PROGRESS")));
        if (command.action === "void" || command.action === "report-error") {
          const [target] = await tx.select().from(appointments)
            .where(and(scope, eq(appointments.id, command.appointmentId))).for("update");
          if (!target) return "not-found";
          if (target.status !== "IN_PROGRESS" && target.status !== "COMPLETED") return "conflict";
          if (command.action === "report-error") {
            await tx.update(appointments).set({ errorReportedAt: now, errorReportedByStaffId: actor.staffId,
              errorReportReason: command.reason?.trim() || null, ownerAlertAt: now }).where(eq(appointments.id, target.id));
          } else {
            if (actor.role !== "OWNER" && !account.allowStaffVoidActiveCut) return "forbidden";
            await tx.update(appointments).set({ status: "CANCELLED", voidedAt: now, voidedByStaffId: actor.staffId,
              voidedReason: command.reason?.trim() || null, ownerAlertAt: actor.role === "STAFF" ? now : target.ownerAlertAt })
              .where(eq(appointments.id, target.id));
          }
          return "ok";
        }
        if (command.action === "assign-service") {
          const [target] = await tx.select().from(appointments).where(and(scope, eq(appointments.id, command.appointmentId), eq(appointments.status, "COMPLETED"), eq(appointments.needsServiceAssignment, true))).for("update");
          if (!target) return "conflict";
          const [service] = await tx.select().from(services).where(and(eq(services.id, command.serviceId), eq(services.active, true), eq(services.area, station.area === "SPA" ? "spa" : "barberia"))).for("share");
          if (!service || service.id === CONSULTATION_CUT_ID || isPendingServiceName(service.name) || service.priceCents <= 0) return "not-found";
          const lines = await tx.select({ serviceId: appointmentServices.serviceId }).from(appointmentServices).where(eq(appointmentServices.appointmentId, target.id));
          if (lines.some((line) => line.serviceId !== CONSULTATION_CUT_ID)) return "conflict";
          await tx.delete(appointmentServices).where(eq(appointmentServices.appointmentId, target.id));
          await tx.insert(appointmentServices).values({ appointmentId: target.id, position: 0, serviceId: service.id, name: service.name, durationMinutes: service.durationMinutes, priceCents: service.priceCents });
          await tx.update(appointments).set({ needsServiceAssignment: false, isServicePendingDefinition: false }).where(eq(appointments.id, target.id));
          return "ok";
        }
        if (command.action === "extend") {
          if (!occupied || occupied.id !== command.appointmentId || !occupied.startedAt) return "conflict";
          const duration = TimeSlot.create(occupied.startsAt, occupied.endsAt).durationMinutes;
          const previous = turnDeadline(occupied.startedAt, duration, occupied.extensionMinutes);
          const next = turnDeadline(occupied.startedAt, duration, occupied.extensionMinutes + TURN_EXTENSION_MINUTES);
          if (previous <= now || next <= previous) return "no-time";
          await tx.update(appointments).set({ extensionMinutes: occupied.extensionMinutes + TURN_EXTENSION_MINUTES }).where(eq(appointments.id, occupied.id));
          return "ok";
        }
        if (command.action === "finish" || command.action === "define-service") {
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
              ...(command.action === "define-service" && { endsAt: new Date(occupied.startsAt.getTime() + turnDurationMinutes(service.durationMinutes, station.area) * MINUTE_MS) }) })
              .where(eq(appointments.id, occupied.id));
            if (command.action === "define-service") return "ok";
          }
          const [estimate] = await tx.select({ minutes: sum(appointmentServices.durationMinutes) }).from(appointmentServices)
            .where(eq(appointmentServices.appointmentId, occupied.id));
          const duration = turnDurationMinutes(Number(estimate.minutes), station.area);
          await tx.update(appointments).set({
            status: "COMPLETED", completedAt: now, completedByStaffId: actor.staffId, autoClosed: false, needsServiceAssignment: false,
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
          const start = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
          const slot = TimeSlot.ofMinutes(start, turnDurationMinutes(entry.durationMinutes, station.area));
          const [overlap] = await tx.select({ id: appointments.id }).from(appointments)
            .where(and(scope, inArray(appointments.status, WAITING_FOR_CHAIR),
              lt(appointments.startsAt, slot.end), gt(appointments.endsAt, slot.start))).limit(1);
          if (overlap) return "conflict";
          const [service] = entry.serviceId ? await tx.select().from(services)
            .where(and(eq(services.id, entry.serviceId), eq(services.active, true),
              eq(services.area, station.area === "SPA" ? "spa" : "barberia"))) : [];
          const customerId = crypto.randomUUID();
          const id = crypto.randomUUID();
          const turn = entry.dailyTurnNumber === null || entry.turnDate === null
            ? (await reserveDailyTurns(tx, entry.area, entry.createdAt, 1))[0]
            : { turnDate: entry.turnDate, area: entry.area, dailyTurnNumber: entry.dailyTurnNumber };
          const customerName = /^En espera #\d+$/.test(entry.name) ? `En atención · Turno #${turn.dailyTurnNumber}` : entry.name;
          await tx.insert(customers).values({ id: customerId, name: customerName, phone: null });
          await tx.insert(appointments).values({ id, barberId: station.id, customerId, customerName,
            startsAt: slot.start, endsAt: slot.end, status: "IN_PROGRESS", source: "WALK_IN", startedAt: now,
            createdByStaffId: actor.staffId, groupId: entry.groupId, isServicePendingDefinition: !service,
            turnDate: turn.turnDate, turnArea: turn.area, dailyTurnNumber: turn.dailyTurnNumber, createdAt: now });
          if (service) await tx.insert(appointmentServices).values({ appointmentId: id, position: 0, serviceId: service.id,
            name: service.name, durationMinutes: service.durationMinutes, priceCents: service.priceCents });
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
    if (await activeCapacityRestriction(tx, station.id, now)) return "conflict";
    if (command.serviceId === CONSULTATION_CUT_ID) return "not-found";
    const [service] = command.serviceId ? await tx.select().from(services)
      .where(and(eq(services.id, command.serviceId), eq(services.active, true),
        eq(services.area, station.area === "SPA" ? "spa" : "barberia"))).for("share") : [];
    if (command.serviceId && !service) return "not-found";
    await lockWaitingQueue(tx);
    const durationMinutes = turnDurationMinutes(service?.durationMinutes, station.area);
    if (!canAccommodateQueue(await projectStationCapacity(tx, now), { staffId: station.id, area: station.area, quantity: 1 }, durationMinutes)) return "no-time";
    const start = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    const slot = TimeSlot.ofMinutes(start, durationMinutes);
    const [conflict] = await tx.select({ id: appointments.id }).from(appointments)
      .where(and(eq(appointments.barberId, station.id), inArray(appointments.status, WAITING_FOR_CHAIR),
        lt(appointments.startsAt, slot.end), gt(appointments.endsAt, slot.start))).limit(1);
    if (conflict) return "conflict";
    const customerId = crypto.randomUUID();
    const id = crypto.randomUUID();
    const [turn] = await reserveDailyTurns(tx, station.area, now, 1);
    const customerName = command.customerName?.trim() || "Cliente al paso";
    await tx.insert(customers).values({ id: customerId, name: customerName, phone: null });
    await tx.insert(appointments).values({
      id, barberId: station.id, customerId, customerName, startsAt: slot.start, endsAt: slot.end,
      status: "IN_PROGRESS", source: "WALK_IN", startedAt: now, createdByStaffId: actor.staffId, isServicePendingDefinition: !service,
      turnDate: turn.turnDate, turnArea: turn.area, dailyTurnNumber: turn.dailyTurnNumber, createdAt: now,
    });
    if (service) await tx.insert(appointmentServices).values({
      appointmentId: id, position: 0, serviceId: service.id, name: service.name,
      durationMinutes: service.durationMinutes, priceCents: service.priceCents,
    });
    return "ok";
  }
}
