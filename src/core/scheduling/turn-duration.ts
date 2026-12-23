import type { ServiceArea } from "../entities/catalog";
import type { StaffArea } from "../entities/staff-access";

/** Operational time reserved for a basic barber service or an undefined haircut. */
export const MIN_TURN_DURATION_MINUTES = 50;
const PENDING_SPA_DURATION_MINUTES = 45;

/** Longer barber services and the actual duration of each spa service are preserved. */
export function turnDurationMinutes(duration?: number | null, area: ServiceArea | StaffArea = "barberia"): number {
  if (area === "spa" || area === "SPA") return duration && duration > 0 ? duration : PENDING_SPA_DURATION_MINUTES;
  return Math.max(MIN_TURN_DURATION_MINUTES, duration ?? MIN_TURN_DURATION_MINUTES);
}
