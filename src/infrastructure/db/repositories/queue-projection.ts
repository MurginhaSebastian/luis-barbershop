import { and, eq, gt, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import { allocateProjectedQueue, type StationCapacity } from "@/core/scheduling/waiting-queue";
import { MINUTE_MS, TimeSlot } from "@/core/entities/time-slot";
import { inChairSlot } from "@/core/entities/appointment";
import { shopDateOf, shopDayRange } from "@/core/scheduling/availability";
import { loadBusinessHoursStatus } from "@/application/use-cases/agenda/station-business-hours";
import type { Db } from "../client";
import { waitingQueue } from "../queue-schema";
import { appointments, barbers } from "../schema";
import { scheduleQueries } from "./schedule-repository";
import { findCapacityBlocks } from "./capacity-repository";
import { WAITING_FOR_CHAIR } from "@/core/entities/station";
import { activeRealBarbers } from "./barber-visibility";

async function projectedQueue(db: Pick<Db, "select">, now: Date, excludingWaitingId?: string) {
  const dayEnd = shopDayRange(shopDateOf(now)).end;
  const [entries, staff, live, reserved] = await Promise.all([
    db.select().from(waitingQueue).where(and(eq(waitingQueue.status, "WAITING"), isNull(waitingQueue.voidedAt), excludingWaitingId ? ne(waitingQueue.id, excludingWaitingId) : undefined)).orderBy(waitingQueue.position),
    db.select().from(barbers).where(activeRealBarbers),
    db.select().from(appointments).where(eq(appointments.status, "IN_PROGRESS")),
    db.select({ staffId: appointments.barberId, start: appointments.startsAt }).from(appointments).where(and(inArray(appointments.status, WAITING_FOR_CHAIR), gt(appointments.endsAt, now), lt(appointments.startsAt, dayEnd))),
  ]);
  const chairs = await Promise.all(staff.map(async (chair) => {
    const current = live.find((row) => row.barberId === chair.id);
    const occupied = current?.startedAt ? inChairSlot(TimeSlot.create(current.startsAt, current.endsAt), current.startedAt, now, current.extensionMinutes) : null;
    const [hours, restrictions] = await Promise.all([
      loadBusinessHoursStatus(scheduleQueries(db), chair.id, now),
      findCapacityBlocks(db, chair.id, TimeSlot.create(now, dayEnd)),
    ]);
    const close = hours.effectiveCloseTime;
    const effectiveCloseTime = close && new Date(restrictions.reduce((limit, block) => Math.min(limit, Math.max(now.getTime(), block.start.getTime())), close.getTime()));
    const availableUntil = effectiveCloseTime && new Date(reserved.filter((row) => row.staffId === chair.id)
      .reduce((limit, row) => Math.min(limit, Math.max(now.getTime(), row.start.getTime())), effectiveCloseTime.getTime()));
    return {
      id: chair.id, area: chair.area, acceptsGeneral: hours.isWithinBusinessHours,
      remainingMinutes: occupied ? Math.max(0, (occupied.end.getTime() - now.getTime()) / MINUTE_MS) : 0,
      effectiveCloseTime,
      availableUntil,
      closeAfterMinutes: availableUntil ? (availableUntil.getTime() - now.getTime()) / MINUTE_MS : 0,
    };
  }));
  return { staff, chairs, ...allocateProjectedQueue(chairs, entries) };
}

export async function projectStationCapacity(db: Pick<Db, "select">, now: Date, excludingWaitingId?: string): Promise<Map<string, StationCapacity>> {
  const { chairs, totals, overflow } = await projectedQueue(db, now, excludingWaitingId);
  return new Map(chairs.map(({ id, area, effectiveCloseTime, availableUntil }) => [id, {
    area, effectiveCloseTime, availableUntil, generalOverflow: overflow.has(area), projectedStart: new Date(now.getTime() + (totals.get(id) ?? 0) * MINUTE_MS),
  }]));
}

export async function projectQueueSlot(db: Pick<Db, "select">, barberId: string, now: Date): Promise<TimeSlot | null> {
  const minutes = (await projectedQueue(db, now)).totals.get(barberId) ?? 0;
  const end = new Date(Math.min(now.getTime() + minutes * MINUTE_MS, shopDayRange(shopDateOf(now)).end.getTime()));
  return end > now ? TimeSlot.create(now, end) : null;
}

export async function projectWaitingCalendar(db: Pick<Db, "select">, now: Date) {
  const { staff, projected } = await projectedQueue(db, now);
  const dayEnd = shopDayRange(shopDateOf(now)).end.getTime();
  return projected.flatMap(({ entry, staffId, offsetMinutes, durationMinutes }) => {
    const start = new Date(now.getTime() + offsetMinutes * MINUTE_MS);
    const end = new Date(Math.min(dayEnd, start.getTime() + durationMinutes * MINUTE_MS));
    if (end <= start) return [];
    return [{ id: entry.id, staffId, barberName: staff.find((p) => p.id === staffId)?.name ?? "", customerName: entry.name, start: start.toISOString(), end: end.toISOString(), durationMinutes }];
  });
}

export async function queueConflict(tx: Pick<Db, "select" | "execute">, barberId: string, slot: TimeSlot, now: Date) {
  await tx.execute(sql`LOCK TABLE waiting_queue IN SHARE MODE`);
  return (await projectQueueSlot(tx, barberId, now))?.overlaps(slot) ?? false;
}
