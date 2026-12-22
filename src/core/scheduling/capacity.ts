import { TimeSlot } from "../entities/time-slot";
import { InvalidCatalogError } from "../errors/domain-errors";
import { shopDateOf, shopDayRange, shopInstant } from "./availability";

export const CAPACITY_CLOCK_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export interface CapacityWindow {
  staffId: string | null;
  fromTime?: string;
  toTime?: string;
}

export function capacitySlot(input: CapacityWindow, now: Date): TimeSlot {
  const date = shopDateOf(now);
  const { end: midnight } = shopDayRange(date);
  const instant = (time: string): Date => {
    if (!CAPACITY_CLOCK_TIME.test(time)) throw new InvalidCatalogError("El horario de cupo lleno no es válido.");
    const [hour, minute] = time.split(":").map(Number);
    return shopInstant(date, hour * 60 + minute);
  };
  const start = input.fromTime ? instant(input.fromTime) : now;
  const end = input.toTime ? instant(input.toTime) : midnight;
  if (end <= start || end <= now) throw new InvalidCatalogError("El horario de cupo lleno debe terminar después de la hora de inicio y de la hora actual.");
  return TimeSlot.create(start < now ? now : start, end);
}
