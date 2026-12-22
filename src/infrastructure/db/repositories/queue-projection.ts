import { and, eq, sql } from "drizzle-orm";
import { projectQueue } from "@/core/scheduling/waiting-queue";
import { MINUTE_MS, TimeSlot } from "@/core/entities/time-slot";
import { inChairSlot } from "@/core/entities/appointment";
import { shopDateOf, shopDayRange } from "@/core/scheduling/availability";
import { loadBusinessHoursStatus } from "@/application/use-cases/agenda/station-business-hours";
import type { Db } from "../client";
import { waitingQueue } from "../queue-schema";
import { appointments, barbers } from "../schema";
import { scheduleQueries } from "./schedule-repository";

export async function projectQueueSlot(db: Pick<Db, "select">, barberId: string, now: Date): Promise<TimeSlot | null> {
  const [entries, staff, live] = await Promise.all([
    db.select().from(waitingQueue).orderBy(waitingQueue.position),
    db.select().from(barbers).where(eq(barbers.active, true)),
    db.select().from(appointments).where(and(eq(appointments.status, "IN_PROGRESS"))),
  ]);
  if (!entries.length) return null;
  const area = staff.find((chair) => chair.id === barberId)?.area;
  if (!area) return null;
  const chairs = await Promise.all(staff.filter((chair) => chair.area === area).map(async (chair) => {
    const current = live.find((row) => row.barberId === chair.id);
    const occupied = current?.startedAt ? inChairSlot(TimeSlot.create(current.startsAt, current.endsAt), current.startedAt, now) : null;
    const hours = await loadBusinessHoursStatus(scheduleQueries(db), chair.id, now);
    return {
      id: chair.id, area: chair.area, acceptsGeneral: hours.isWithinBusinessHours,
      remainingMinutes: occupied ? Math.max(0, (occupied.end.getTime() - now.getTime()) / MINUTE_MS) : 0,
    };
  }));
  const minutes = projectQueue(chairs, entries).get(barberId) ?? 0;
  const end = new Date(Math.min(now.getTime() + minutes * MINUTE_MS, shopDayRange(shopDateOf(now)).end.getTime()));
  return end > now ? TimeSlot.create(now, end) : null;
}

export async function queueConflict(tx: Pick<Db, "select" | "execute">, barberId: string, slot: TimeSlot, now: Date) {
  await tx.execute(sql`LOCK TABLE waiting_queue IN SHARE MODE`);
  return (await projectQueueSlot(tx, barberId, now))?.overlaps(slot) ?? false;
}
