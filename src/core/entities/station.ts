import type { AppointmentStatus } from "./appointment";
import type { StaffArea, StaffSession } from "./staff-access";
import { MINUTE_MS } from "./time-slot";

export const STATION_LABELS = {
  luis: "Silla 1",
  keyler: "Silla 2",
  miguel: "Silla 3",
  jessi: "Estación Spa",
} as const;

export type StationSlug = keyof typeof STATION_LABELS;

export function stationLabel(slug: string | null, area: StaffArea): string {
  if (slug && Object.hasOwn(STATION_LABELS, slug)) return STATION_LABELS[slug as StationSlug];
  return area === "SPA" ? "Estación Spa" : "Mi silla";
}

export function stationBookingMessage(name: string, area: StaffArea): string {
  return area === "SPA"
    ? `Hola, quiero reservar en Spa con ${name}`
    : `Hola, quiero cortarme con ${name}`;
}

export const WAITING_FOR_CHAIR = ["PENDING", "CONFIRMED", "AT_RISK"] as const;
export const NEXT_CHAIR_MINUTES = 15;

export function canOperateStation(actor: StaffSession, staffId: string): boolean {
  return actor.role === "OWNER" || actor.staffId === staffId;
}

export function canViewStation(actor: StaffSession, staffId: string): boolean {
  return actor.role === "OWNER" || canOperateStation(actor, staffId);
}

export function canSeat(status: AppointmentStatus, start: Date, end: Date, now: Date): boolean {
  return (WAITING_FOR_CHAIR as readonly AppointmentStatus[]).includes(status)
    && start.getTime() <= now.getTime() + NEXT_CHAIR_MINUTES * MINUTE_MS
    && end > now;
}

export function isShortService(startedAt: Date, completedAt: Date, durationMinutes: number): boolean {
  return (completedAt.getTime() - startedAt.getTime()) * 100 < durationMinutes * MINUTE_MS * 35;
}
