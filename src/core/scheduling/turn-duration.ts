import type { ServiceArea } from "../entities/catalog";
import type { StaffArea } from "../entities/staff-access";

/** Estimated time reserved only when the haircut is undefined. */
export const MIN_TURN_DURATION_MINUTES = 45;
const PENDING_SPA_DURATION_MINUTES = 45;

/** The catalog duration is authoritative in either area. */
export function turnDurationMinutes(duration?: number | null, area: ServiceArea | StaffArea = "barberia"): number {
  if (duration != null && Number.isFinite(duration) && duration > 0) return duration;
  return area === "spa" || area === "SPA" ? PENDING_SPA_DURATION_MINUTES : MIN_TURN_DURATION_MINUTES;
}
