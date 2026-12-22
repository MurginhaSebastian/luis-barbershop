import { and, asc, eq, gt, gte, isNull, lt, lte, or, sql } from "drizzle-orm";
import { TimeSlot } from "@/core/entities/time-slot";
import { NotFoundError } from "@/core/errors/domain-errors";
import { capacitySlot, type CapacityWindow } from "@/core/scheduling/capacity";
import type { Db } from "../client";
import { capacityRestrictions } from "../capacity-schema";
import { barbers } from "../schema";

type Reader = Pick<Db, "select">;
const ownScope = (staffId: string | null) => staffId ? eq(capacityRestrictions.staffId, staffId) : isNull(capacityRestrictions.staffId);
const applicableScope = (staffId: string | null) => or(ownScope(staffId), isNull(capacityRestrictions.staffId));

export async function findCapacityBlocks(db: Reader, staffId: string, range: TimeSlot): Promise<TimeSlot[]> {
  const rows = await db.select().from(capacityRestrictions).where(and(applicableScope(staffId),
    lt(capacityRestrictions.startsAt, range.end), gt(capacityRestrictions.endsAt, range.start)));
  return rows.map((row) => TimeSlot.create(row.startsAt, row.endsAt));
}

export async function activeCapacityRestriction(db: Reader, staffId: string | null, now: Date) {
  const rows = await db.select().from(capacityRestrictions).where(and(applicableScope(staffId),
    lte(capacityRestrictions.startsAt, now), gt(capacityRestrictions.endsAt, now)));
  return rows.find((row) => row.staffId === null) ?? rows[0] ?? null;
}

export class DrizzleCapacityRepository {
  constructor(private readonly db: Db) {}

  active(staffId: string | null, now: Date) {
    return activeCapacityRestriction(this.db, staffId, now);
  }

  upcoming(staffId: string | null, now: Date) {
    return this.db.select().from(capacityRestrictions).where(and(applicableScope(staffId), gt(capacityRestrictions.endsAt, now)))
      .orderBy(asc(capacityRestrictions.startsAt));
  }

  findBlocks(staffId: string, range: TimeSlot) {
    return findCapacityBlocks(this.db, staffId, range);
  }

  async pause(input: CapacityWindow, now: Date): Promise<void> {
    const slot = capacitySlot(input, now);
    await this.db.transaction(async (tx) => {
      // Same lock as new bookings and station/queue entry; existing appointments stay untouched.
      await tx.execute(sql`LOCK TABLE schedule_blocks IN SHARE ROW EXCLUSIVE MODE`);
      if (input.staffId) {
        const [staff] = await tx.select({ id: barbers.id }).from(barbers).where(and(eq(barbers.id, input.staffId), eq(barbers.active, true)));
        if (!staff) throw new NotFoundError("El profesional");
      }
      const [existing] = await tx.select().from(capacityRestrictions).where(and(ownScope(input.staffId),
        lte(capacityRestrictions.startsAt, slot.start), gt(capacityRestrictions.endsAt, slot.start), gte(capacityRestrictions.endsAt, slot.end)));
      if (!existing) await tx.insert(capacityRestrictions).values({ staffId: input.staffId, startsAt: slot.start, endsAt: slot.end });
    });
  }

  async resume(staffId: string | null, now: Date): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`LOCK TABLE schedule_blocks IN SHARE ROW EXCLUSIVE MODE`);
      await tx.delete(capacityRestrictions).where(and(ownScope(staffId), gt(capacityRestrictions.endsAt, now)));
    });
  }
}
