import type { IScheduleRepository } from "@/application/ports/repositories/schedule-repository";
import { TimeSlot } from "@/core/entities/time-slot";
import { businessHoursRange, evaluateBusinessHours } from "@/core/scheduling/business-hours";
import { shopDayRange } from "@/core/scheduling/availability";

import { findEffectiveWeeklyHours } from "./effective-hours";

/** La misma configuración para el estado visible y la validación transaccional de Al paso. */
export async function loadBusinessHoursStatus(
  schedule: Pick<IScheduleRepository, "findBusinessHours" | "findBlocks" | "findOwnWeeklyHours">,
  staffId: string,
  now: Date,
) {
  const { today, last } = businessHoursRange(now);
  const range = TimeSlot.create(shopDayRange(today).start, shopDayRange(last).end);
  const [week, blocks] = await Promise.all([
    findEffectiveWeeklyHours(schedule, staffId),
    schedule.findBlocks(staffId, range),
  ]);
  return evaluateBusinessHours(week, blocks, now);
}
