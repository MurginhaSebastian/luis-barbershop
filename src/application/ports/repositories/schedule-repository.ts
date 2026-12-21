import type { ScheduleBlock } from "@/core/entities/catalog";
import type { TimeSlot } from "@/core/entities/time-slot";
import type { BusinessHours } from "@/core/scheduling/availability";

export interface IScheduleRepository {
  /** Tramos de apertura de la barbería (comunes a todos los barberos); 0 = domingo. */
  findBusinessHours(weekday: number): Promise<BusinessHours[]>;
  /** null = hereda el horario general; un día vacío significa descanso. */
  findOwnWeeklyHours?(barberId: string): Promise<BusinessHours[][] | null>;
  saveOwnWeeklyHours?(barberId: string, week: BusinessHours[][] | null): Promise<void>;
  /** Bloqueos del barbero más los de toda la barbería (feriados, cierres) que se cruzan con el rango. */
  findBlocks(barberId: string, range: TimeSlot): Promise<TimeSlot[]>;
  /** Sustituye todos los tramos de ese día. */
  saveBusinessHours(weekday: number, hours: readonly BusinessHours[]): Promise<void>;
  /** Todos los bloqueos que aún no han terminado en ese instante. */
  findBlocksFrom(from: Date): Promise<ScheduleBlock[]>;
  addBlock(block: ScheduleBlock): Promise<void>;
  removeBlock(id: string): Promise<void>;
}
