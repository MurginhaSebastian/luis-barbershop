import type { AbsenceConflict } from "@/application/ports/repositories/absence-repository";
import { and, eq, gt, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { absenceSlots, activeQuickAbsence, ABSENT_TODAY_REASON, type AbsenceInput } from "@/core/scheduling/absence";
import { TimeSlot } from "@/core/entities/time-slot";
import { shopDateOf, shopInstant, shopWeekday } from "@/core/scheduling/availability";
import { inChairSlot } from "@/core/entities/appointment";
import { InvalidCatalogError, NotFoundError } from "@/core/errors/domain-errors";
import { findEffectiveHours } from "@/application/use-cases/agenda/effective-hours";
import type { Db } from "../client";
import { appointments, barbers, customers, scheduleBlocks } from "../schema";
import { waitingQueue } from "../queue-schema";
import { lockBarber } from "./appointment-repository";
import { lockWaitingQueue } from "./queue-repository";
import { scheduleQueries } from "./schedule-repository";

const pending = ["PENDING", "CONFIRMED", "AT_RISK"] as const;
type Reader = Pick<Db, "select">;



async function alternatives(db: Reader, staffId: string | null, range: TimeSlot, now: Date) {
  if (!staffId) return [];
  const [staff] = await db.select().from(barbers).where(eq(barbers.id, staffId));
  if (!staff) return [];
  const peers = await db.select().from(barbers).where(and(eq(barbers.area, staff.area), eq(barbers.active, true), ne(barbers.id, staffId)));
  const schedule = scheduleQueries(db);
  const date = shopDateOf(range.start);
  const result = [];
  for (const peer of peers) {
    const hours = await findEffectiveHours(schedule, peer.id, shopWeekday(date));
    if (!hours.some((h) => shopInstant(date, h.openMinute) <= range.start && shopInstant(date, h.closeMinute) >= range.end)) continue;
    if ((await schedule.findBlocks(peer.id, range)).length) continue;
    const busy = await db.select().from(appointments).where(and(eq(appointments.barberId, peer.id),
      or(and(inArray(appointments.status, pending), lt(appointments.startsAt, range.end), gt(appointments.endsAt, range.start)),
        eq(appointments.status, "IN_PROGRESS"))));
    if (busy.some((a) => a.status !== "IN_PROGRESS" || (a.startedAt && inChairSlot(TimeSlot.create(a.startsAt, a.endsAt), a.startedAt, now, a.extensionMinutes).overlaps(range)))) continue;
    const queue = await db.select({ id: waitingQueue.id }).from(waitingQueue).where(and(eq(waitingQueue.status, "WAITING"), or(eq(waitingQueue.staffId, peer.id), and(isNull(waitingQueue.staffId), eq(waitingQueue.area, peer.area)))));
    if (queue.length && shopDateOf(now) === date) continue;
    result.push({ id: peer.id, name: peer.name });
  }
  return result;
}

async function conflicts(db: Reader, input: AbsenceInput, slots: TimeSlot[], now: Date): Promise<AbsenceConflict[]> {
  if (input.barberId) {
    const [staff] = await db.select({ id: barbers.id }).from(barbers).where(eq(barbers.id, input.barberId));
    if (!staff) throw new NotFoundError("El profesional");
  }
  const rows = await db.select({ appointment: appointments, phone: customers.phone }).from(appointments)
    .innerJoin(customers, eq(appointments.customerId, customers.id))
    .where(and(input.barberId ? eq(appointments.barberId, input.barberId) : undefined, inArray(appointments.status, pending),
      or(...slots.map((s) => and(lt(appointments.startsAt, s.end), gt(appointments.endsAt, s.start))))));
  const result: AbsenceConflict[] = await Promise.all(rows.map(async ({ appointment: a, phone }) => ({
    id: a.id, kind: "appointment", name: a.customerName, phone: phone && /^\+?\d{8,15}$/.test(phone) ? phone : null,
    start: a.startsAt.toISOString(), alternatives: await alternatives(db, input.barberId ? a.barberId : null, TimeSlot.create(a.startsAt, a.endsAt), now),
  })));
  if (slots.some((s) => s.overlaps(TimeSlot.create(now, shopInstant(shopDateOf(now), 1440))))) {
    const waiting = await db.select().from(waitingQueue).where(and(eq(waitingQueue.status, "WAITING"), input.barberId ? eq(waitingQueue.staffId, input.barberId) : undefined));
    for (const w of waiting) {
      result.push({ id: w.id, kind: "waiting", name: w.name, phone: null, start: null,
        alternatives: await alternatives(db, input.barberId ? w.staffId : null, TimeSlot.ofMinutes(now, w.durationMinutes), now) });
    }
  }
  return result;
}

export class DrizzleAbsenceRepository {
  constructor(private readonly db: Db) {}

  inspect(input: AbsenceInput, now: Date): Promise<AbsenceConflict[]> {
    return conflicts(this.db, input, absenceSlots(input, now), now);
  }

  async confirm(input: AbsenceInput, now: Date, acknowledgedIds: string[]): Promise<AbsenceConflict[]> {
    const slots = absenceSlots(input, now);
    return this.db.transaction(async (tx) => {
      const staff = await tx.select({ id: barbers.id }).from(barbers).where(input.barberId ? eq(barbers.id, input.barberId) : undefined);
      for (const { id } of staff.sort((a, b) => a.id.localeCompare(b.id))) await lockBarber(tx, id);
      await tx.execute(sql`LOCK TABLE schedule_blocks IN SHARE ROW EXCLUSIVE MODE`);
      await lockWaitingQueue(tx);
      if (input.quick) {
        const [existing] = await tx.select().from(scheduleBlocks).where(and(eq(scheduleBlocks.barberId, input.barberId!), eq(scheduleBlocks.reason, ABSENT_TODAY_REASON), eq(scheduleBlocks.endsAt, slots[0].end)));
        if (existing) return [];
      }
      const affected = await conflicts(tx, input, slots, now);
      if (affected.some((c) => !acknowledgedIds.includes(c.id))) return affected;
      await tx.insert(scheduleBlocks).values(slots.map((slot) => ({
        barberId: input.barberId, startsAt: slot.start, endsAt: slot.end, reason: input.quick ? ABSENT_TODAY_REASON : input.reason.trim() || "Permiso",
      })));
      return [];
    });
  }

  async reactivateToday(staffId: string, now: Date): Promise<void> {
    await this.db.transaction(async (tx) => {
      await lockBarber(tx, staffId);
      await tx.delete(scheduleBlocks).where(and(eq(scheduleBlocks.barberId, staffId), eq(scheduleBlocks.reason, ABSENT_TODAY_REASON),
        eq(scheduleBlocks.endsAt, shopInstant(shopDateOf(now), 1440)), gt(scheduleBlocks.endsAt, now)));
    });
  }

  async reassign(input: AbsenceInput, id: string, kind: AbsenceConflict["kind"], target: string, now: Date) {
    if (!input.barberId) throw new InvalidCatalogError("No se puede reasignar durante un cierre general.");
    const slots = absenceSlots(input, now);
    await this.db.transaction(async (tx) => {
      for (const staffId of [input.barberId!, target].sort()) await lockBarber(tx, staffId);
      await tx.execute(sql`LOCK TABLE business_hours, staff_weekly_hours, schedule_blocks IN SHARE MODE`);
      await lockWaitingQueue(tx);
      const current = (await conflicts(tx, input, slots, now)).find((c) => c.id === id && c.kind === kind);
      if (!current?.alternatives.some((a) => a.id === target)) throw new InvalidCatalogError("La alternativa ya no está disponible.");
      if (kind === "appointment") {
        await tx.update(appointments).set({ barberId: target }).where(and(eq(appointments.id, id), eq(appointments.barberId, input.barberId!), inArray(appointments.status, pending)));
      } else {
        await tx.update(waitingQueue).set({ staffId: target }).where(and(eq(waitingQueue.id, id), eq(waitingQueue.staffId, input.barberId!)));
      }
    });
  }

  async absenceId(staffId: string, now: Date): Promise<string | null> {
    const rows = await this.db.select().from(scheduleBlocks).where(and(eq(scheduleBlocks.barberId, staffId), eq(scheduleBlocks.reason, ABSENT_TODAY_REASON), gt(scheduleBlocks.endsAt, now)));
    return rows.find((r) => activeQuickAbsence({ ...r, slot: TimeSlot.create(r.startsAt, r.endsAt) }, staffId, now))?.id ?? null;
  }
}
