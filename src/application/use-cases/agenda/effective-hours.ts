import type { IScheduleRepository } from "@/application/ports/repositories/schedule-repository";

type ScheduleReader = Pick<IScheduleRepository, "findBusinessHours" | "findOwnWeeklyHours">;

/** Semana local de Lima; ausencia de configuración significa heredar la semana general. */
export async function findEffectiveWeeklyHours(schedule: ScheduleReader, staffId: string) {
  return (await schedule.findOwnWeeklyHours?.(staffId)) ??
    Promise.all(Array.from({ length: 7 }, (_, weekday) => schedule.findBusinessHours(weekday)));
}

export async function findEffectiveHours(schedule: ScheduleReader, staffId: string, weekday: number) {
  const own = await schedule.findOwnWeeklyHours?.(staffId);
  return own ? own[weekday] : schedule.findBusinessHours(weekday);
}
