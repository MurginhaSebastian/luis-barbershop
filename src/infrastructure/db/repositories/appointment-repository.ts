import { and, asc, desc, eq, gt, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { IAppointmentRepository } from "@/application/ports/repositories/appointment-repository";
import { CONSULTATION_CUT_ID } from "@/core/entities/catalog";
import { turnDurationMinutes } from "@/core/scheduling/turn-duration";
import { turnDeadline } from "@/core/scheduling/turn-autoclose";
import type { Customer } from "@/core/entities/customer";
import { Appointment, AppointmentStatus, inChairSlot } from "@/core/entities/appointment";
import { BORN_CONFIRMED_UNDER_MINUTES } from "@/core/scheduling/booking-policy";
import { confirmationDeadline } from "@/core/entities/confirmation";
import { TimeSlot } from "@/core/entities/time-slot";
import { NotFoundError, SlotUnavailableError } from "@/core/errors/domain-errors";
import { bookingWindow, shopDateOf, shopInstant, shopWeekday } from "@/core/scheduling/availability";
import type { Db } from "../client";
import { appointmentProducts, appointments, appointmentServices, barbers, bookingConfirmations, customers, products, services } from "../schema";
import { scheduleQueries } from "./schedule-repository";
import { findCapacityBlocks } from "./capacity-repository";
import { queueConflict } from "./queue-projection";
import { findEffectiveHours } from "@/application/use-cases/agenda/effective-hours";

type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

const EXCLUSION_VIOLATION = "23P01";

/** Drizzle envuelve el error de pg en `cause`: se recorre la cadena buscando el código. */
export function isOverlapViolation(error: unknown): boolean {
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    if ((e as { code?: string }).code === EXCLUSION_VIOLATION) return true;
  }
  return false;
}

/**
 * La restricción anti-solape se comprueba tras escribir: dos escrituras simultáneas del mismo barbero se
 * esperarían entre sí (deadlock). En fila por barbero, la segunda ve la primera ya guardada.
 */
export function lockBarber(tx: Pick<Db, "execute">, barberId: string) {
  return tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${barberId}, 0))`);
}

/** Called under the per-barber transaction lock. Never changes historical prices or scheduled slots. */
export async function closeDueTurnForBarber(tx: Pick<Db, "select" | "update">, barberId: string, now: Date): Promise<number> {
  const [live] = await tx.select().from(appointments).where(and(eq(appointments.barberId, barberId), eq(appointments.status, "IN_PROGRESS")));
  if (!live) return 0;
  const [barber] = await tx.select({ area: barbers.area }).from(barbers).where(eq(barbers.id, barberId));
  const lines = await tx.select({ id: appointmentServices.serviceId, duration: appointmentServices.durationMinutes }).from(appointmentServices).where(eq(appointmentServices.appointmentId, live.id));
  const pending = live.isServicePendingDefinition || !lines.length || lines.some((line) => line.id === CONSULTATION_CUT_ID);
  const duration = turnDurationMinutes(pending ? undefined : lines.reduce((total, line) => total + line.duration, 0), barber?.area);
  const end = turnDeadline(live.startedAt ?? live.startsAt, duration, live.extensionMinutes);
  if (end > now) return 0;
  const result = await tx.update(appointments).set({ status: "COMPLETED", completedAt: end, autoClosed: true,
    needsServiceAssignment: pending, isServicePendingDefinition: pending, shortDurationFlag: false })
    .where(and(eq(appointments.id, live.id), eq(appointments.status, "IN_PROGRESS")));
  return result.rowCount ?? 0;
}

export async function closeDueTurns(db: Db, now: Date, staffId?: string): Promise<number> {
  const live = await db.select({ barberId: appointments.barberId }).from(appointments).where(and(eq(appointments.status, "IN_PROGRESS"), staffId ? eq(appointments.barberId, staffId) : undefined));
  let closed = 0;
  for (const { barberId } of live) {
    closed += await db.transaction(async (tx) => {
      await lockBarber(tx, barberId);
      return closeDueTurnForBarber(tx, barberId, now);
    });
  }
  return closed;
}

/** Momento en que entra en CONFIRMED, con el reloj de la base (como created_at). */
const confirmedNow = (status: AppointmentStatus) => (status === AppointmentStatus.CONFIRMED ? { confirmedAt: sql`now()` } : {});

export async function liveConflict(tx: Pick<Db, "select" | "update">, barberId: string, slot: TimeSlot): Promise<boolean> {
  await closeDueTurnForBarber(tx, barberId, new Date());
  const [live] = await tx.select().from(appointments)
    .where(and(eq(appointments.barberId, barberId), eq(appointments.status, "IN_PROGRESS")));
  return !!live?.startedAt && inChairSlot(TimeSlot.create(live.startsAt, live.endsAt), live.startedAt, new Date(), live.extensionMinutes).overlaps(slot);
}

export async function scheduleConflict(tx: Pick<Db, "select" | "execute">, barberId: string, slot: TimeSlot): Promise<boolean> {
  await tx.execute(sql`LOCK TABLE business_hours, staff_weekly_hours, schedule_blocks IN SHARE MODE`);
  if ((await scheduleQueries(tx).findBlocks(barberId, slot)).length > 0) return true;
  const date = shopDateOf(slot.start);
  const hours = await findEffectiveHours(scheduleQueries(tx), barberId, shopWeekday(date));
  return !hours.some(({ openMinute, closeMinute }) =>
    slot.start >= shopInstant(date, openMinute) && slot.end <= shopInstant(date, closeMinute));
}

export class DrizzleAppointmentRepository implements IAppointmentRepository {
  constructor(private readonly db: Db) {}

  async findById(id: string): Promise<Appointment | null> {
    const rows = await this.db.select().from(appointments).where(eq(appointments.id, id));
    const [appointment] = await this.withLines(rows);
    return appointment ?? null;
  }

  async findInRange(range: TimeSlot): Promise<Appointment[]> {
    const rows = await this.db
      .select()
      .from(appointments)
      .where(and(lt(appointments.startsAt, range.end), gt(appointments.endsAt, range.start)));
    return this.withLines(rows);
  }

  async findByStatusFrom(status: AppointmentStatus, from: Date): Promise<Appointment[]> {
    const rows = await this.db
      .select()
      .from(appointments)
      .where(and(eq(appointments.status, status), gt(appointments.endsAt, from)));
    return this.withLines(rows);
  }

  async findByBarberInRange(barberId: string, range: TimeSlot): Promise<Appointment[]> {
    const rows = await this.db
      .select()
      .from(appointments)
      .where(
        and(eq(appointments.barberId, barberId),
          or(and(lt(appointments.startsAt, range.end), gt(appointments.endsAt, range.start)),
            and(eq(appointments.status, "IN_PROGRESS"), lt(appointments.startedAt, range.end)))),
      );
    return this.withLines(rows);
  }

  async findByCustomerFrom(customerId: string, from: Date): Promise<Appointment[]> {
    const rows = await this.db
      .select()
      .from(appointments)
      .where(and(eq(appointments.customerId, customerId), gt(appointments.endsAt, from)));
    return this.withLines(rows);
  }

  async findNeedsServiceAssignment(staffId: string): Promise<Appointment[]> {
    return this.withLines(await this.db.select().from(appointments).where(and(eq(appointments.barberId, staffId), eq(appointments.status, "COMPLETED"), eq(appointments.needsServiceAssignment, true))).orderBy(asc(appointments.completedAt)));
  }

  async findRecentCompleted(customerId: string): Promise<Appointment[]> {
    const rows = await this.db.select().from(appointments)
      .where(and(eq(appointments.customerId, customerId), eq(appointments.status, AppointmentStatus.COMPLETED), eq(appointments.needsServiceAssignment, false)))
      .orderBy(desc(appointments.startsAt), desc(appointments.id)).limit(2);
    return this.withLines(rows);
  }

  async completeFinished(at: Date): Promise<number> {
    const closed = await closeDueTurns(this.db, at);
    const result = await this.db.update(appointments)
      .set({ status: AppointmentStatus.COMPLETED })
      .where(and(lte(appointments.endsAt, at), eq(appointments.isServicePendingDefinition, false), inArray(appointments.status, [AppointmentStatus.PENDING, AppointmentStatus.CONFIRMED])));
    return closed + (result.rowCount ?? 0);
  }

  private async withLines(rows: (typeof appointments.$inferSelect)[]): Promise<Appointment[]> {
    if (rows.length === 0) return [];

    const ids = rows.map((r) => r.id);
    const [serviceRows, productRows] = await Promise.all([
      this.db
        .select()
        .from(appointmentServices)
        .where(inArray(appointmentServices.appointmentId, ids))
        .orderBy(asc(appointmentServices.position)),
      this.db
        .select()
        .from(appointmentProducts)
        .where(inArray(appointmentProducts.appointmentId, ids))
        .orderBy(asc(appointmentProducts.position)),
    ]);

    return rows.map((r) =>
      Appointment.restore({
        id: r.id,
        barberId: r.barberId,
        customerId: r.customerId,
        customerName: r.customerName,
        notes: r.notes,
        createdAt: r.createdAt,
        completedAt: r.completedAt,
        autoClosed: r.autoClosed,
        needsServiceAssignment: r.needsServiceAssignment,
        extensionMinutes: r.extensionMinutes,
        slot: TimeSlot.create(r.startsAt, r.endsAt),
        status: r.status,
        source: r.source,
        startedAt: r.startedAt,
        groupId: r.groupId,
        isServicePendingDefinition: r.isServicePendingDefinition,
        turnDate: r.turnDate,
        dailyTurnNumber: r.dailyTurnNumber,
        services: serviceRows
          .filter((s) => s.appointmentId === r.id)
          .map(({ serviceId, name, durationMinutes, priceCents }) => ({ serviceId, name, durationMinutes, priceCents })),
        products: productRows
          .filter((p) => p.appointmentId === r.id)
          .map(({ productId, name, quantity, unitPriceCents }) => ({ productId, name, quantity, unitPriceCents })),
      }),
    );
  }

  async updateStatus(next: Appointment, expected: AppointmentStatus): Promise<boolean> {
    try {
      return await this.db.transaction(async (tx) => {
        // De AT_RISK a CONFIRMED vuelve a ocupar agenda: otro cliente pudo tomar el hueco mientras tanto.
        await lockBarber(tx, next.barberId);
        if (next.status === AppointmentStatus.CONFIRMED && (await liveConflict(tx, next.barberId, next.slot) ||
            (expected === AppointmentStatus.AT_RISK && (await scheduleConflict(tx, next.barberId, next.slot) || await queueConflict(tx, next.barberId, next.slot, new Date()))))) {
          throw new SlotUnavailableError();
        }
        const changed = await tx
          .update(appointments)
          .set({ status: next.status, ...confirmedNow(next.status) })
          .where(and(eq(appointments.id, next.id), eq(appointments.status, expected), eq(appointments.barberId, next.barberId), eq(sql<Date>`date_trunc('milliseconds', ${appointments.startsAt})`, next.slot.start)))
          .returning({ id: appointments.id });
        return changed.length > 0;
      });
    } catch (error) {
      if (isOverlapViolation(error)) throw new SlotUnavailableError();
      throw error;
    }
  }

  async moveIfCurrent(original: Appointment, target: TimeSlot, barberId = original.barberId): Promise<boolean> {
    try {
      return await this.db.transaction(async (tx) => {
        for (const id of [...new Set([original.barberId, barberId])].sort()) await lockBarber(tx, id);
        if (await scheduleConflict(tx, barberId, target) || (await findCapacityBlocks(tx, barberId, target)).length > 0) return false;
        if (await liveConflict(tx, barberId, target) || await queueConflict(tx, barberId, target, new Date())) return false;
        const overlaps = await tx.select({ id: appointments.id }).from(appointments).where(and(
          eq(appointments.barberId, barberId), inArray(appointments.status, ["AT_RISK", "PENDING", "CONFIRMED"]),
          lt(appointments.startsAt, target.end), gt(appointments.endsAt, target.start),
        ));
        if (overlaps.some(({ id }) => id !== original.id)) return false;
        const changed = await tx.update(appointments).set({
          barberId, startsAt: target.start, endsAt: target.end, reminderSentAt: null,
          ...(original.status === AppointmentStatus.PENDING && target.start.getTime() - Date.now() < BORN_CONFIRMED_UNDER_MINUTES * 60_000
            ? { status: AppointmentStatus.CONFIRMED, ...confirmedNow(AppointmentStatus.CONFIRMED) } : {}),
        }).where(and(eq(appointments.id, original.id), eq(sql<Date>`date_trunc('milliseconds', ${appointments.startsAt})`, original.slot.start),
          eq(appointments.barberId, original.barberId), eq(appointments.status, original.status), gt(appointments.startsAt, sql`now()`))).returning({ id: appointments.id });
        if (changed.length !== 1) return false;
        await tx.update(bookingConfirmations).set({ confirmBy: confirmationDeadline(target.start) })
          .where(eq(bookingConfirmations.appointmentId, original.id));
        return true;
      });
    } catch (error) {
      if (isOverlapViolation(error)) return false;
      throw error;
    }
  }

  async claimReminder(id: string, at: Date): Promise<boolean> {
    const claimed = await this.db
      .update(appointments)
      .set({ reminderSentAt: at })
      .where(and(eq(appointments.id, id), eq(appointments.status, AppointmentStatus.PENDING), isNull(appointments.reminderSentAt)))
      .returning({ id: appointments.id });
    return claimed.length > 0;
  }

  async releaseReminder(id: string): Promise<void> {
    await this.db.update(appointments).set({ reminderSentAt: null }).where(eq(appointments.id, id));
  }

  async changeGroup(members: readonly Appointment[], start: Date | null, now: Date, preview = false): Promise<boolean> {
    if (!members.length || !members[0].groupId) return false;
    const ids = members.map((member) => member.id);
    const earliest = Math.min(...members.map((member) => member.slot.start.getTime()));
    const delta = start ? start.getTime() - earliest : 0;
    try {
      await this.db.transaction(async (tx) => {
        for (const id of [...new Set(members.map((member) => member.barberId))].sort()) await lockBarber(tx, id);
        const rows = await tx.select().from(appointments).where(inArray(appointments.id, ids)).for("update");
        if (rows.length !== members.length || members.some((member) => !rows.some((row) => row.id === member.id && row.groupId === member.groupId && row.status === member.status && row.barberId === member.barberId && row.startsAt.getTime() === member.slot.start.getTime()))) throw new SlotUnavailableError();
        if (!start && members.some((member) => !member.customerCanCancel(now))) throw new SlotUnavailableError();
        if (start) {
          await tx.execute(sql`LOCK TABLE business_hours, staff_weekly_hours, schedule_blocks IN SHARE MODE`);
          const { notBefore, notAfter } = bookingWindow(now);
          if (start < notBefore || start > notAfter || members.some((member) => member.slot.start <= now)) throw new SlotUnavailableError();
          const targets = new Map<string, TimeSlot>();
          const staffEnds = new Map<string, number>();
          for (const member of [...members].sort((a, b) => a.slot.start.getTime() - b.slot.start.getTime())) {
            const target = TimeSlot.ofMinutes(new Date(Math.max(member.slot.start.getTime() + delta, staffEnds.get(member.barberId) ?? 0)), member.slot.durationMinutes);
            targets.set(member.id, target);
            staffEnds.set(member.barberId, target.end.getTime());
            if (await scheduleConflict(tx, member.barberId, target) || (await findCapacityBlocks(tx, member.barberId, target)).length > 0 || await liveConflict(tx, member.barberId, target) || await queueConflict(tx, member.barberId, target, now)) throw new SlotUnavailableError();
            const overlaps = await tx.select({ id: appointments.id }).from(appointments).where(and(eq(appointments.barberId, member.barberId), inArray(appointments.status, ["PENDING", "CONFIRMED", "AT_RISK"]), lt(appointments.startsAt, target.end), gt(appointments.endsAt, target.start)));
            if (overlaps.some((row) => !ids.includes(row.id))) throw new SlotUnavailableError();
          }
          if (preview) return;
          // La restricción EXCLUDE es inmediata. Liberar temporalmente dentro de la transacción permite mover un bloque continuo completo.
          await tx.update(appointments).set({ status: "CANCELLED" }).where(inArray(appointments.id, ids));
          for (const member of members) {
            const target = targets.get(member.id)!;
            await tx.update(appointments).set({ startsAt: target.start, endsAt: target.end, status: member.status, reminderSentAt: null }).where(eq(appointments.id, member.id));
            await tx.update(bookingConfirmations).set({ confirmBy: confirmationDeadline(target.start) }).where(eq(bookingConfirmations.appointmentId, member.id));
          }
        } else if (!preview) {
          await tx.update(appointments).set({ status: "CANCELLED" }).where(inArray(appointments.id, ids));
        }
      });
      return true;
    } catch (error) {
      if (error instanceof SlotUnavailableError || isOverlapViolation(error)) return false;
      throw error;
    }
  }

  /** Inserta o actualiza la cita y reemplaza sus líneas, todo en una transacción. */
  async save(appointment: Appointment, displacing: readonly Appointment[] = []): Promise<void> {
    await this.saveMany([{ appointment, displacing }]);
  }

  async saveMany(entries: readonly { appointment: Appointment; displacing?: readonly Appointment[] }[], customer?: Customer): Promise<Appointment[]> {
    try {
      return await this.db.transaction(async (tx) => {
        const barberIds = [...new Set(entries.map(({ appointment }) => appointment.barberId))].sort();
        for (const barberId of barberIds) await lockBarber(tx, barberId);
        let customerId = customer?.id;
        if (customer) {
          const [byId] = await tx.select({ id: customers.id }).from(customers).where(eq(customers.id, customer.id));
          if (!byId) {
            const [saved] = await tx.insert(customers).values(customer).onConflictDoUpdate({ target: customers.phone, set: { phone: sql`excluded.phone` } }).returning({ id: customers.id });
            customerId = saved.id;
          }
        }
        const saved: Appointment[] = [];
        for (const { appointment: original, displacing = [] } of entries) {
          const appointment = customerId ? Appointment.restore({ ...original, customerId }) : original;
          if (appointment.groupId) {
            const [profile] = await tx.select().from(barbers).where(eq(barbers.id, appointment.barberId)).for("share");
            if (!profile?.active) throw new SlotUnavailableError();
          }
          await this.saveInTransaction(tx, appointment, displacing);
          saved.push(appointment);
        }
        return saved;
      });
    } catch (error) {
      if (isOverlapViolation(error)) throw new SlotUnavailableError();
      throw error;
    }
  }

  private async saveInTransaction(tx: Transaction, appointment: Appointment, displacing: readonly Appointment[]) {
    const row = {
      id: appointment.id,
      barberId: appointment.barberId,
      customerId: appointment.customerId,
      customerName: appointment.customerName,
      notes: appointment.notes,
      startsAt: appointment.slot.start,
      endsAt: appointment.slot.end,
      status: appointment.status,
      source: appointment.source,
      groupId: appointment.groupId,
      isServicePendingDefinition: appointment.isServicePendingDefinition,
    };
    if (appointment.blocksSchedule() && await scheduleConflict(tx, appointment.barberId, appointment.slot)) {
      const existing = await tx.select({ id: appointments.id }).from(appointments)
        .where(and(eq(appointments.id, appointment.id), eq(appointments.startsAt, appointment.slot.start), eq(appointments.endsAt, appointment.slot.end)));
      if (existing.length === 0) throw new SlotUnavailableError();
    }
    if (appointment.blocksSchedule() && (await liveConflict(tx, appointment.barberId, appointment.slot) || await queueConflict(tx, appointment.barberId, appointment.slot, new Date()))) {
      throw new SlotUnavailableError();
    }
    // Una reserva nueva comparte el bloqueo de las filas del catálogo con su eliminación.
    const [existingAppointment] = await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.id, appointment.id));
    if (!existingAppointment) {
      if (appointment.blocksSchedule() && (await findCapacityBlocks(tx, appointment.barberId, appointment.slot)).length > 0) throw new SlotUnavailableError();
      const serviceIds = [...new Set(appointment.services.map((line) => line.serviceId))];
      const liveServices = serviceIds.length ? await tx.select({ id: services.id }).from(services)
        .where(and(inArray(services.id, serviceIds), isNull(services.deletedAt))).orderBy(services.id).for("share") : [];
      if (liveServices.length !== serviceIds.length) throw new NotFoundError("El servicio");
      const productIds = [...new Set(appointment.products.map((line) => line.productId))];
      if (productIds.length) {
        const liveProducts = await tx.select({ id: products.id }).from(products)
          .where(and(inArray(products.id, productIds), isNull(products.deletedAt))).orderBy(products.id).for("share");
        if (liveProducts.length !== productIds.length) throw new NotFoundError("El producto");
      }
    }
    for (const { id } of displacing) {
      const expired = await tx
        .update(appointments)
        .set({ status: AppointmentStatus.EXPIRED })
        .where(and(eq(appointments.id, id), eq(appointments.status, AppointmentStatus.AT_RISK)))
        .returning({ id: appointments.id });
      if (expired.length === 0) throw new SlotUnavailableError();
    }
    await tx
      .insert(appointments)
      .values({ ...row, ...confirmedNow(row.status) })
      .onConflictDoUpdate({
        target: appointments.id,
        set: { startsAt: row.startsAt, endsAt: row.endsAt, status: row.status },
      });
    await tx.delete(appointmentServices).where(eq(appointmentServices.appointmentId, appointment.id));
    await tx.delete(appointmentProducts).where(eq(appointmentProducts.appointmentId, appointment.id));
    if (appointment.services.length > 0) await tx
      .insert(appointmentServices)
      .values(appointment.services.map((s, position) => ({ ...s, appointmentId: appointment.id, position })));
    if (appointment.products.length > 0) {
      await tx
        .insert(appointmentProducts)
        .values(appointment.products.map((p, position) => ({ ...p, appointmentId: appointment.id, position })));
    }
  }
}
