import { canAccommodateQueue, type QueueInput, type StationCapacity } from "@/core/scheduling/waiting-queue";
import { turnDurationMinutes } from "@/core/scheduling/turn-duration";
import { shopTime } from "@/application/shop-time";

export function queueCapacityFeedback(capacity: ReadonlyMap<string, StationCapacity>, input: Pick<QueueInput, "staffId" | "area" | "quantity">, durationMinutes?: number) {
  const minutes = turnDurationMinutes(durationMinutes, input.area);
  const duration = minutes * 60_000;
  const chairs = [...capacity].filter(([id, chair]) => chair.area === input.area && (!input.staffId || id === input.staffId) && chair.effectiveCloseTime)
    .map(([, chair]) => ({ start: chair.projectedStart.getTime(), close: chair.effectiveCloseTime!.getTime(), end: (chair.availableUntil ?? chair.effectiveCloseTime)!.getTime(), overflow: chair.generalOverflow }));
  const available = chairs.reduce((sum, chair) => sum + Math.max(0, Math.floor((chair.end - chair.start) / 60_000)), 0);
  const fits = canAccommodateQueue(capacity, input, minutes);
  const close = chairs.length ? shopTime(new Date(Math.max(...chairs.map((chair) => chair.close)))) : null;
  let end = 0;
  if (fits) {
    for (let index = 0; index < input.quantity; index++) {
      const chair = chairs.sort((a, b) => a.start - b.start).find((item) => item.start + duration <= item.end)!;
      chair.start += duration;
      end = Math.max(end, chair.start);
    }
  }
  const priorBooking = chairs.some((chair) => chair.end < chair.close);
  return { fits, close, priorBooking, message: fits ? `Terminaría ~${shopTime(new Date(end))} · Cierra ${close}` : chairs.some((chair) => chair.overflow) ? "Hay esperas pendientes que exceden la capacidad disponible." : `Solo quedan ${available} min disponibles${priorBooking ? " antes de las citas agendadas" : ""}${close ? ` · Cierra ${close}` : ""}.` };
}
