import { and, eq, gt, isNull, lt, lte, or, sql } from "drizzle-orm";
import { EARLY_CLOSURE_REASON } from "@/application/use-cases/agenda/early-closure";
import { shopDateOf, shopDayRange } from "@/core/scheduling/availability";
import type { IScheduleRepository } from "@/application/ports/repositories/schedule-repository";
import type { ScheduleBlock } from "@/core/entities/catalog";
import { TimeSlot } from "@/core/entities/time-slot";
import type { BusinessHours } from "@/core/scheduling/availability";
import type { Db } from "../client";
import { businessHours, scheduleBlocks, staffWeeklyHours } from "../schema";

/** También se usa dentro de la transacción que inicia un cliente al paso. */
export function scheduleQueries(db: Pick<Db, "select">): Pick<IScheduleRepository, "findBusinessHours" | "findBlocks" | "findOwnWeeklyHours"> {
  return {
    findBusinessHours: (weekday) => db
      .select({ openMinute: businessHours.openMinute, closeMinute: businessHours.closeMinute })
      .from(businessHours)
      .where(eq(businessHours.weekday, weekday))
      .orderBy(businessHours.openMinute),
    findOwnWeeklyHours: async (barberId) => {
      const [row] = await db.select({ week: staffWeeklyHours.week }).from(staffWeeklyHours)
        .where(eq(staffWeeklyHours.barberId, barberId));
      return row?.week ?? null;
    },
    findBlocks: async (barberId, range) => {
      const rows = await db.select({ startsAt: scheduleBlocks.startsAt, endsAt: scheduleBlocks.endsAt })
        .from(scheduleBlocks)
        .where(and(
          or(eq(scheduleBlocks.barberId, barberId), isNull(scheduleBlocks.barberId)),
          lt(scheduleBlocks.startsAt, range.end),
          gt(scheduleBlocks.endsAt, range.start),
        ));
      return rows.map((r) => TimeSlot.create(r.startsAt, r.endsAt));
    },
  };
}

export class DrizzleScheduleRepository implements IScheduleRepository {
  constructor(private readonly db: Db) {}

  async findBusinessHours(weekday: number): Promise<BusinessHours[]> {
    return scheduleQueries(this.db).findBusinessHours(weekday);
  }

  async findOwnWeeklyHours(barberId: string): Promise<BusinessHours[][] | null> {
    return (await scheduleQueries(this.db).findOwnWeeklyHours!(barberId));
  }

  async saveOwnWeeklyHours(barberId: string, week: BusinessHours[][] | null): Promise<void> {
    if (week === null) {
      await this.db.delete(staffWeeklyHours).where(eq(staffWeeklyHours.barberId, barberId));
      return;
    }
    await this.db.insert(staffWeeklyHours).values({ barberId, week })
      .onConflictDoUpdate({ target: staffWeeklyHours.barberId, set: { week } });
  }

  async findBlocks(barberId: string, range: TimeSlot): Promise<TimeSlot[]> {
    return scheduleQueries(this.db).findBlocks(barberId, range);
  }

  async saveBusinessHours(weekday: number, hours: readonly BusinessHours[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.delete(businessHours).where(eq(businessHours.weekday, weekday));
      if (hours.length > 0) await tx.insert(businessHours).values(hours.map((h) => ({ ...h, weekday })));
    });
  }

  async findBlocksFrom(from: Date): Promise<ScheduleBlock[]> {
    const rows = await this.db.select().from(scheduleBlocks).where(gt(scheduleBlocks.endsAt, from));
    return rows.map((r) => ({
      id: r.id,
      barberId: r.barberId,
      slot: TimeSlot.create(r.startsAt, r.endsAt),
      reason: r.reason,
    }));
  }

  async addBlock({ id, barberId, slot, reason }: ScheduleBlock): Promise<void> {
    await this.db.insert(scheduleBlocks).values({ id, barberId, startsAt: slot.start, endsAt: slot.end, reason });
  }

  async removeBlock(id: string): Promise<void> {
    await this.db.delete(scheduleBlocks).where(eq(scheduleBlocks.id, id));
  }

  async setEarlyClosure(now: Date, close: boolean): Promise<void> {
    const end = shopDayRange(shopDateOf(now)).end;
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`LOCK TABLE schedule_blocks IN SHARE ROW EXCLUSIVE MODE`);
      const active = and(isNull(scheduleBlocks.barberId), eq(scheduleBlocks.reason, EARLY_CLOSURE_REASON),
        lte(scheduleBlocks.startsAt, now), eq(scheduleBlocks.endsAt, end));
      if (!close) {
        await tx.delete(scheduleBlocks).where(active);
        return;
      }
      const existing = await tx.select({ id: scheduleBlocks.id }).from(scheduleBlocks).where(active).limit(1);
      if (!existing.length) await tx.insert(scheduleBlocks).values({
        id: crypto.randomUUID(), barberId: null, startsAt: now, endsAt: end, reason: EARLY_CLOSURE_REASON,
      });
    });
  }
}
