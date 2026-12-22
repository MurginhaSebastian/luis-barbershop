import type { StaffArea } from "../entities/staff-access";

export interface WaitingEntry {
  id: string;
  staffId: string | null;
  area: StaffArea;
  groupId: string;
  name: string;
  position: number;
  serviceId: string | null;
  durationMinutes: number;
  isServicePendingDefinition: boolean;
  createdAt: Date;
}

export interface QueueInput {
  staffId: string | null;
  area: StaffArea;
  quantity: number;
  name?: string;
  serviceId?: string | null;
}

const DEFAULT_WAITING_MINUTES = 45;

/** Prioriza un corte base del catálogo, por encima de complementos de pocos minutos. */
export function estimatedWaitingMinutes(services: readonly { name?: string; durationMinutes: number }[]): number {
  const preferences = [/^(?:corte )?cl[aá]sico$/i, /^corte(?: de cabello| est[aá]ndar)?$/i, /^fade$/i];
  for (const preference of preferences) {
    const base = services.find((service) => preference.test(service.name?.trim() ?? ""));
    if (base) return base.durationMinutes;
  }
  return services.length ? Math.min(...services.map(({ durationMinutes }) => durationMinutes)) : DEFAULT_WAITING_MINUTES;
}

/** Assign the general queue to the next available chair in its own area. */
export function projectQueue(
  chairs: readonly { id: string; area: StaffArea; remainingMinutes: number; acceptsGeneral: boolean }[],
  entries: readonly Pick<WaitingEntry, "staffId" | "area" | "durationMinutes">[],
): Map<string, number> {
  const totals = new Map(chairs.map((chair) => [chair.id, chair.remainingMinutes]));
  for (const entry of entries) {
    if (entry.staffId && totals.has(entry.staffId))
      totals.set(entry.staffId, totals.get(entry.staffId)! + entry.durationMinutes);
  }
  for (const entry of entries) {
    if (entry.staffId) continue;
    const candidates = chairs.filter((chair) => chair.area === entry.area && chair.acceptsGeneral)
      .sort((a, b) => totals.get(a.id)! - totals.get(b.id)! || a.id.localeCompare(b.id));
    const next = candidates[0];
    if (next) totals.set(next.id, totals.get(next.id)! + entry.durationMinutes);
  }
  return totals;
}
