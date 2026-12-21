import type { IAppointmentRepository } from "@/application/ports/repositories/appointment-repository";
import type { IScheduleRepository } from "@/application/ports/repositories/schedule-repository";
import { AppointmentStatus } from "@/core/entities/appointment";
import type { ScheduleBlock } from "@/core/entities/catalog";
import { TimeSlot } from "@/core/entities/time-slot";
import { addDays, shopDateOf, shopDayRange } from "@/core/scheduling/availability";
import { openingStatus } from "@/core/scheduling/opening-status";
import { shopTime } from "@/application/shop-time";

export const EARLY_CLOSURE_REASON = "Cierre anticipado";

export function isEarlyClosure(block: ScheduleBlock, now: Date): boolean {
  return block.barberId === null && block.reason === EARLY_CLOSURE_REASON
    && block.slot.start <= now && block.slot.end > now && block.slot.end.getTime() === shopDayRange(shopDateOf(now)).end.getTime();
}

export interface EarlyClosureStatus {
  closed: boolean;
  reopening: string | null;
}

interface EarlyClosureDeps {
  schedule: Pick<IScheduleRepository, "findBlocksFrom" | "findBusinessHours"> & {
    setEarlyClosure(now: Date, close: boolean): Promise<void>;
  };
  appointments: Pick<IAppointmentRepository, "findInRange">;
  now: () => Date;
}

export class EarlyClosureUseCase {
  constructor(private readonly deps: EarlyClosureDeps) {}

  async status(now = this.deps.now()): Promise<EarlyClosureStatus> {
    const blocks = await this.deps.schedule.findBlocksFrom(now);
    if (!blocks.some((block) => isEarlyClosure(block, now))) return { closed: false, reopening: null };
    const week = await Promise.all(Array.from({ length: 7 }, (_, weekday) => this.deps.schedule.findBusinessHours(weekday)));
    const next = openingStatus(week, blocks.filter((block) => block.barberId === null).map((block) => block.slot), now);
    const opening = next?.open === false ? next.opensAt : null;
    const day = opening && shopDateOf(opening) === addDays(shopDateOf(now), 1) ? "mañana"
      : opening && new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", weekday: "long", day: "numeric", month: "long" }).format(opening);
    return { closed: true, reopening: opening ? `${day} a las ${shopTime(opening)}` : null };
  }

  async countPending(now = this.deps.now()): Promise<number> {
    const range = TimeSlot.create(now, shopDayRange(shopDateOf(now)).end);
    const appointments = await this.deps.appointments.findInRange(range);
    return appointments.filter((appointment) => appointment.slot.start >= now &&
      (appointment.status === AppointmentStatus.PENDING || appointment.status === AppointmentStatus.CONFIRMED)).length;
  }

  async setClosed(close: boolean, now = this.deps.now()): Promise<void> {
    await this.deps.schedule.setEarlyClosure(now, close);
  }
}
