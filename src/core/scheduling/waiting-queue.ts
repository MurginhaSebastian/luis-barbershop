import { turnDurationMinutes } from "./turn-duration";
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

/** The unknown service reserves the standard operational turn. */
export function estimatedWaitingMinutes(_services: readonly { name?: string; durationMinutes: number }[]): number {
  return turnDurationMinutes();
}

/** Assign the general queue to the next available chair in its own area. */
export function projectQueue(
  chairs: readonly { id: string; area: StaffArea; remainingMinutes: number; acceptsGeneral: boolean }[],
  entries: readonly Pick<WaitingEntry, "staffId" | "area" | "durationMinutes">[],
): Map<string, number> {
  const totals = new Map(chairs.map((chair) => [chair.id, chair.remainingMinutes]));
  for (const entry of entries) {
    if (entry.staffId && totals.has(entry.staffId))
      totals.set(entry.staffId, totals.get(entry.staffId)! + turnDurationMinutes(entry.durationMinutes));
  }
  for (const entry of entries) {
    if (entry.staffId) continue;
    const candidates = chairs.filter((chair) => chair.area === entry.area && chair.acceptsGeneral)
      .sort((a, b) => totals.get(a.id)! - totals.get(b.id)! || a.id.localeCompare(b.id));
    const next = candidates[0];
    if (next) totals.set(next.id, totals.get(next.id)! + turnDurationMinutes(entry.durationMinutes));
  }
  return totals;
}
