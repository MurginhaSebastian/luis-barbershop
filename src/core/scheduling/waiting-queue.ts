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

type ProjectionChair = { id: string; area: StaffArea; remainingMinutes: number; acceptsGeneral: boolean };
type ProjectionEntry = Pick<WaitingEntry, "staffId" | "area" | "durationMinutes">;

/** Asigna la cola general al próximo profesional disponible de su propia área. */
export function allocateProjectedQueue<T extends ProjectionEntry>(chairs: readonly ProjectionChair[], entries: readonly T[]) {
  const totals = new Map(chairs.map((chair) => [chair.id, chair.remainingMinutes]));
  const projected: { entry: T; staffId: string; offsetMinutes: number; durationMinutes: number }[] = [];
  const assign = (entry: T, staffId: string) => {
    const offsetMinutes = totals.get(staffId)!;
    const durationMinutes = turnDurationMinutes(entry.durationMinutes);
    projected.push({ entry, staffId, offsetMinutes, durationMinutes });
    totals.set(staffId, offsetMinutes + durationMinutes);
  };
  for (const entry of entries) {
    if (entry.staffId && chairs.some((chair) => chair.id === entry.staffId && chair.area === entry.area)) assign(entry, entry.staffId);
  }
  for (const entry of entries) {
    if (entry.staffId) continue;
    const candidates = chairs.filter((chair) => chair.area === entry.area && chair.acceptsGeneral)
      .sort((a, b) => totals.get(a.id)! - totals.get(b.id)! || a.id.localeCompare(b.id));
    if (candidates[0]) assign(entry, candidates[0].id);
  }
  return { totals, projected };
}

export function projectQueue(chairs: readonly ProjectionChair[], entries: readonly ProjectionEntry[]): Map<string, number> {
  return allocateProjectedQueue(chairs, entries).totals;
}
