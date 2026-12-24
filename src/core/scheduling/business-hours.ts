import type { TimeSlot } from "../entities/time-slot";
import { addDays, shopDateOf, shopInstant, shopWeekday, type BusinessHours } from "./availability";
import { MAX_DAYS_AHEAD } from "./booking-policy";

export interface BusinessHoursStatus {
  isWithinBusinessHours: boolean;
  nextOpening: Date | null;
  nextOpeningLabel: string | null;
  businessHoursMessage: string | null;
  effectiveCloseTime: Date | null;
}

export function businessHoursRange(now: Date) {
  const today = shopDateOf(now);
  return { today, last: addDays(today, MAX_DAYS_AHEAD) };
}

const weekdays = new Intl.DateTimeFormat("es-PE", { weekday: "long", timeZone: "America/Lima" });
const clock = new Intl.DateTimeFormat("es-PE", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "America/Lima" });

/** El primer instante libre en una franja, descontando los cierres globales y del profesional. */
function firstOpening(start: number, end: number, blocks: readonly TimeSlot[]): number | null {
  let candidate = start;
  for (const block of blocks) {
    if (block.start.getTime() > candidate) break;
    candidate = Math.max(candidate, block.end.getTime());
    if (candidate >= end) return null;
  }
  return candidate < end ? candidate : null;
}

/** Semana con índice 0 = domingo. Lima no tiene horario de verano. */
export function evaluateBusinessHours(
  weeklyHours: readonly (readonly BusinessHours[])[],
  reservationsClosed: readonly TimeSlot[],
  now: Date = new Date(),
): BusinessHoursStatus {
  const { today, last } = businessHoursRange(now);
  const blocks = reservationsClosed.toSorted((a, b) => a.start.getTime() - b.start.getTime());
  let opening: Date | null = null;
  for (let date = today; date <= last && !opening; date = addDays(date, 1)) {
    const hours = (weeklyHours[shopWeekday(date)] ?? []).toSorted((a, b) => a.openMinute - b.openMinute);
    for (const hour of hours) {
      const start = Math.max(now.getTime(), shopInstant(date, hour.openMinute).getTime());
      const end = shopInstant(date, hour.closeMinute).getTime();
      const candidate = firstOpening(start, end, blocks);
      if (candidate === null) continue;
      if (candidate === now.getTime()) {
        const close = blocks.reduce((limit, block) => block.start >= now ? Math.min(limit, block.start.getTime()) : limit, end);
        return { isWithinBusinessHours: true, nextOpening: null, nextOpeningLabel: null, businessHoursMessage: null, effectiveCloseTime: new Date(close) };
      }
      opening = new Date(candidate);
      break;
    }
  }
  const nextOpeningLabel = opening
    ? shopDateOf(opening) === today
      ? `Abre hoy a las ${clock.format(opening)}`
      : `Próxima apertura: ${weekdays.format(opening)} ${clock.format(opening)}`
    : null;
  return {
    isWithinBusinessHours: false,
    nextOpening: opening,
    nextOpeningLabel,
    businessHoursMessage: nextOpeningLabel ? `Fuera de horario · ${nextOpeningLabel}` : "Cerrado hoy",
    effectiveCloseTime: null,
  };
}
