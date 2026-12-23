import type { IScheduleRepository } from "@/application/ports/repositories/schedule-repository";
import type { BusinessHours } from "@/core/scheduling/availability";

type ScheduleReader = Pick<IScheduleRepository, "findBusinessHours" | "findOwnWeeklyHours">;

/** El profesional puede acortar la jornada común, pero nunca ampliarla. */
export function intersectHours(general: readonly BusinessHours[], own: readonly BusinessHours[]): BusinessHours[] {
  return general.flatMap((shop) => own.flatMap((staff) => {
    const openMinute = Math.max(shop.openMinute, staff.openMinute);
    const closeMinute = Math.min(shop.closeMinute, staff.closeMinute);
    return openMinute < closeMinute ? [{ openMinute, closeMinute }] : [];
  }));
}

/** Semana local de Lima; ausencia de configuración significa heredar la semana general. */
export async function findEffectiveWeeklyHours(schedule: ScheduleReader, staffId: string) {
  const [own, general] = await Promise.all([
    schedule.findOwnWeeklyHours?.(staffId),
    Promise.all(Array.from({ length: 7 }, (_, weekday) => schedule.findBusinessHours(weekday))),
  ]);
  return own ? general.map((hours, day) => intersectHours(hours, own[day] ?? [])) : general;
}

export async function findEffectiveHours(schedule: ScheduleReader, staffId: string, weekday: number) {
  const [own, general] = await Promise.all([schedule.findOwnWeeklyHours?.(staffId), schedule.findBusinessHours(weekday)]);
  return own ? intersectHours(general, own[weekday] ?? []) : general;
}
