import { z } from "zod";
import { TimeSlot } from "../entities/time-slot";
import { InvalidCatalogError } from "../errors/domain-errors";
import { shopDateOf, shopDayRange, shopInstant } from "./availability";

const clockTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const capacityWindowSchema = z.object({
  staffId: z.uuid().nullable(),
  fromTime: clockTime.optional(),
  toTime: clockTime.optional(),
});
export type CapacityWindow = z.infer<typeof capacityWindowSchema>;

export function capacitySlot(input: CapacityWindow, now: Date): TimeSlot {
  const date = shopDateOf(now);
  const { end: midnight } = shopDayRange(date);
  const instant = (time: string): Date => {
    const [hour, minute] = time.split(":").map(Number);
    return shopInstant(date, hour * 60 + minute);
  };
  const start = input.fromTime ? instant(input.fromTime) : now;
  const end = input.toTime ? instant(input.toTime) : midnight;
  if (end <= start || end <= now) throw new InvalidCatalogError("El horario de cupo lleno debe terminar después de la hora de inicio y de la hora actual.");
  return TimeSlot.create(start < now ? now : start, end);
}
