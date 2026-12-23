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
  turnDate?: string | null;
  dailyTurnNumber?: number | null;
}

export interface QueueInput {
  staffId: string | null;
  area: StaffArea;
  quantity: number;
  name?: string;
  serviceId?: string | null;
}

type ProjectionChair = { id: string; area: StaffArea; remainingMinutes: number; acceptsGeneral: boolean; closeAfterMinutes?: number };
type ProjectionEntry = Pick<WaitingEntry, "staffId" | "area" | "durationMinutes">;

/** Asigna la cola general al próximo profesional disponible de su propia área. */
export function allocateProjectedQueue<T extends ProjectionEntry>(chairs: readonly ProjectionChair[], entries: readonly T[]) {
  const totals = new Map(chairs.map((chair) => [chair.id, chair.remainingMinutes]));
  const overflow = new Set<StaffArea>();
  const projected: { entry: T; staffId: string; offsetMinutes: number; durationMinutes: number }[] = [];
  const assign = (entry: T, staffId: string) => {
    const offsetMinutes = totals.get(staffId)!;
    const durationMinutes = turnDurationMinutes(entry.durationMinutes, entry.area);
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
    const fits = candidates.find((chair) => totals.get(chair.id)! + turnDurationMinutes(entry.durationMinutes, entry.area) <= (chair.closeAfterMinutes ?? Infinity));
    if (!fits) overflow.add(entry.area);
    if (fits ?? candidates[0]) assign(entry, (fits ?? candidates[0]).id);
  }
  return { totals, projected, overflow };
}

export type StationCapacity = { area: StaffArea; projectedStart: Date; effectiveCloseTime: Date | null; availableUntil?: Date | null; generalOverflow?: boolean };

/** La cola general solo puede aceptar grupos que se puedan repartir completos entre sus sillas. */
export function canAccommodateQueue(capacity: ReadonlyMap<string, StationCapacity>, input: Pick<QueueInput, "staffId" | "area" | "quantity">, durationMinutes: number): boolean {
  const duration = turnDurationMinutes(durationMinutes, input.area) * 60_000;
  let spaces = 0;
  for (const [id, chair] of capacity) {
    if (chair.area !== input.area || (input.staffId && id !== input.staffId) || !chair.effectiveCloseTime) continue;
    if (chair.generalOverflow) return false;
    const end = chair.availableUntil ?? chair.effectiveCloseTime;
    spaces += Math.max(0, Math.floor((end.getTime() - chair.projectedStart.getTime()) / duration));
  }
  return spaces >= input.quantity;
}

export function projectQueue(chairs: readonly ProjectionChair[], entries: readonly ProjectionEntry[]): Map<string, number> {
  return allocateProjectedQueue(chairs, entries).totals;
}
