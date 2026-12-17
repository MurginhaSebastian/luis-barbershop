import type { StaffArea } from "./staff-access";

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
    ? `Hola, quiero reservar una cita en Spa con ${name}`
    : `Hola, quiero reservar una cita con ${name}`;
}
