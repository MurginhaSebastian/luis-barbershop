import { CONSULTATION_CUT_ID, isPendingServiceName, coversArea, primaryArea, type Service, type ServiceArea } from "@/core/entities/catalog";
import type { TimeSlot } from "@/core/entities/time-slot";
import { InvalidAppointmentError, NotFoundError } from "@/core/errors/domain-errors";
import { availableSlots, bookingWindow, shopDayRange, shopWeekday } from "@/core/scheduling/availability";
import type { IAppointmentRepository } from "@/application/ports/repositories/appointment-repository";
import type { IBarberRepository } from "@/application/ports/repositories/barber-repository";
import type { IScheduleRepository } from "@/application/ports/repositories/schedule-repository";
import type { IServiceRepository } from "@/application/ports/repositories/service-repository";

import { findEffectiveHours } from "../agenda/effective-hours";

export interface AvailabilityDeps {
  barbers: IBarberRepository;
  services: IServiceRepository;
  schedule: IScheduleRepository;
  appointments: IAppointmentRepository;
  now: () => Date;
  findCapacityBlocks?: (barberId: string, range: TimeSlot) => Promise<TimeSlot[]>;
  closeDueTurns?: (now: Date, staffId?: string) => Promise<number>;
  projectQueue?: (barberId: string, now: Date) => Promise<TimeSlot | null>;
}

type SlotOptions = { immediate?: boolean; now?: Date; primaryAreaOnly?: boolean };

/** Servicios pedidos (sin repetir), en el orden pedido; todos deben existir y estar activos. */
export async function loadBookableServices(repo: IServiceRepository, ids: readonly string[], allowConsultation = false): Promise<Service[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) throw new InvalidAppointmentError("Elige al menos un servicio.");
  const found = await repo.findByIds(unique);
  return unique.map((id) => {
    const service = found.find((s) => s.id === id);
    if (!service?.active || isPendingServiceName(service.name) || (id === CONSULTATION_CUT_ID && (!allowConsultation || unique.length !== 1))) throw new NotFoundError("Servicio");
    return service;
  });
}

export async function findFreeSlots(
  deps: AvailabilityDeps,
  barberId: string,
  date: string,
  durationMinutes: number,
  options?: SlotOptions,
): Promise<TimeSlot[]> {
  const now = options?.now ?? deps.now();
  const barber = await deps.barbers.findById(barberId);
  if (!barber?.active) throw new NotFoundError("Barbero");

  const range = shopDayRange(date);
  const { notBefore, notAfter } = bookingWindow(now, options?.immediate ? 0 : undefined);
  if (range.end <= notBefore || range.start > notAfter) return [];
  await deps.closeDueTurns?.(now, barberId);
  const [hours, blocks, appointments, projectedQueue, capacityBlocks] = await Promise.all([
    findEffectiveHours(deps.schedule, barberId, shopWeekday(date)),
    deps.schedule.findBlocks(barberId, range),
    deps.appointments.findByBarberInRange(barberId, range),
    deps.projectQueue?.(barberId, now),
    deps.findCapacityBlocks?.(barberId, range),
  ]);
  const busy = [...blocks, ...(capacityBlocks ?? []), ...(projectedQueue ? [projectedQueue] : []), ...appointments.flatMap((a) => a.occupiedSlot(now) ?? [])];
  // The caller has already resolved the operational duration in the service area.
  // Booking a short SPA service or moving a historical slot must not round it again.
  return availableSlots({ date, hours, busy, durationMinutes, now, immediate: options?.immediate });
}

export interface BarberSlots {
  barberId: string;
  name: string;
  isOwner: boolean;
  slots: TimeSlot[];
}

/** Huecos libres del barbero elegido o, sin preferencia (null), de cada profesional activo del área. */
export async function findFreeSlotsByBarber(
  deps: AvailabilityDeps,
  barberId: string | null,
  date: string,
  durationMinutes: number,
  area: ServiceArea,
  options?: SlotOptions,
): Promise<BarberSlots[]> {
  const now = options?.now ?? deps.now();
  const barbers = (await deps.barbers.findAllActive()).filter((b) =>
    b.active && (options?.primaryAreaOnly ? primaryArea(b) === area : coversArea(b, area)) && (!barberId || b.id === barberId));
  if (barberId && barbers.length === 0) throw new NotFoundError("Barbero");
  return Promise.all(
    barbers.map(async (b) => ({
      barberId: b.id,
      name: b.name,
      isOwner: b.isOwner ?? false,
      slots: await findFreeSlots(deps, b.id, date, durationMinutes, { ...options, now }),
    })),
  );
}
