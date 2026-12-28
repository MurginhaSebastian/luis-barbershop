export const CONSULTATION_CUT_ID = "00000000-0000-4000-8000-000000000070";
export const CONSULTATION_CUT_NAME = "Corte a consultar";

export function isPendingServiceName(name: string): boolean {
  return /^(?:por definir|por cotizar)$/u.test(name.trim().toLowerCase());
}

export function isPublicService(service: Pick<Service, "id" | "name">): boolean {
  return service.id !== CONSULTATION_CUT_ID && !isPendingServiceName(service.name);
}

import type { TimeSlot } from "./time-slot";

export type ServiceArea = "barberia" | "spa";
export const SERVICE_AREAS: readonly ServiceArea[] = ["barberia", "spa"];
export const AREA_LABEL: Record<ServiceArea, string> = { barberia: "Barbería", spa: "Spa y estilista" };

/** Precios en céntimos de sol (PEN) para no operar con decimales. */
export interface Service {
  id: string;
  name: string;
  durationMinutes: number;
  description?: string | null;
  priceCents: number;
  active: boolean;
  countsForGoal?: boolean;
  /** Foto propia subida desde el panel; sin ella la web usa una de ejemplo. */
  imageUrl?: string | null;
  /** Opcional como `isOwner`; ausente = barbería. */
  area?: ServiceArea;
}

export interface Product {
  id: string;
  name: string;
  priceCents: number;
  active: boolean;
  /** Foto propia subida desde el panel; sin ella la tarjeta muestra un cuadro neutro. */
  imageUrl?: string | null;
}

export interface Barber {
  id: string;
  name: string;
  active: boolean;
  /** Opcional para no tocar los barberos falsos de las pruebas; ausente = false. */
  isOwner?: boolean;
  /** Áreas que atiende; ausente = solo barbería. */
  areas?: ServiceArea[];
}

export function coversArea(barber: Barber, area: ServiceArea): boolean {
  return (barber.areas ?? ["barberia"]).includes(area);
}

/** La estación viene del área principal configurada en Equipo, incluso en perfiles históricos multiarea. */
export function primaryArea(barber: Pick<Barber, "areas">): ServiceArea {
  return barber.areas?.[0] ?? "barberia";
}

/** Orden estable con el dueño al final: es el último recurso al repartir citas. */
export function ownerLast<T extends { isOwner?: boolean }>(list: readonly T[]): T[] {
  return [...list.filter((b) => !b.isOwner), ...list.filter((b) => b.isOwner)];
}

export interface ScheduleBlock {
  id: string;
  /** null = toda la barbería (feriado, cierre). */
  barberId: string | null;
  slot: TimeSlot;
  reason: string | null;
}
