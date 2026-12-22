import { TimeSlot } from "../entities/time-slot";
import { InvalidCatalogError } from "../errors/domain-errors";
import { addDays, shopDateOf, shopDayRange, shopInstant } from "./availability";

export const ABSENT_TODAY_REASON = "Ausente hoy";

export interface AbsenceInput {
  barberId: string | null;
  from: string;
  to: string;
  fromTime?: string;
  toTime?: string;
  reason: string;
  quick?: boolean;
}

function minute(value: string): number {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new InvalidCatalogError("La hora no es válida.");
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}

/** Las franjas parciales se aplican a cada día del rango, incluyendo ambos extremos. */
export function absenceSlots(input: AbsenceInput, now: Date): TimeSlot[] {
  if (input.quick) {
    if (!input.barberId) throw new InvalidCatalogError("Elige un profesional.");
    return [TimeSlot.create(now, shopDayRange(shopDateOf(now)).end)];
  }
  if (input.from > input.to) throw new InvalidCatalogError("El fin debe ser posterior al inicio.");
  if (input.from < shopDateOf(now) || input.to > addDays(input.from, 365)) {
    throw new InvalidCatalogError("Elige un rango válido de hasta un año.");
  }
  if (!input.fromTime && !input.toTime) return [TimeSlot.create(shopDayRange(input.from).start, shopDayRange(input.to).end)];
  if (!input.fromTime || !input.toTime) throw new InvalidCatalogError("Indica ambas horas.");
  const start = minute(input.fromTime);
  const end = minute(input.toTime);
  if (end <= start) throw new InvalidCatalogError("La hora de fin debe ser posterior.");
  const slots: TimeSlot[] = [];
  for (let day = input.from; day <= input.to; day = addDays(day, 1)) {
    const slot = TimeSlot.create(shopInstant(day, start), shopInstant(day, end));
    if (slot.end > now) slots.push(slot);
  }
  if (!slots.length) throw new InvalidCatalogError("Ese periodo ya pasó.");
  return slots;
}

export function activeQuickAbsence(block: { barberId: string | null; reason: string | null; slot: TimeSlot }, staffId: string, now: Date): boolean {
  return block.barberId === staffId && block.reason === ABSENT_TODAY_REASON &&
    block.slot.start <= now && block.slot.end.getTime() === shopDayRange(shopDateOf(now)).end.getTime();
}

