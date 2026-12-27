import { MINUTE_MS } from "../entities/time-slot";
import { shopDateOf, shopInstant } from "./availability";

export const TURN_EXTENSION_MINUTES = 15;
export const AUTO_CLOSE_MINUTE = 21 * 60;

export function turnDeadline(startedAt: Date, durationMinutes: number, extensionMinutes = 0): Date {
  const close = shopInstant(shopDateOf(startedAt), AUTO_CLOSE_MINUTE).getTime();
  const estimated = startedAt.getTime() + (durationMinutes + extensionMinutes) * MINUTE_MS;
  // Un registro legado iniciado fuera del horario no puede terminar antes del inicio.
  return new Date(Math.max(startedAt.getTime(), Math.min(estimated, close)));
}
