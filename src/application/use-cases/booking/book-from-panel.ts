import { Appointment, AppointmentStatus, totalDuration } from "@/core/entities/appointment";
import { type Customer, normalizePhone } from "@/core/entities/customer";
import { TimeSlot } from "@/core/entities/time-slot";
import { BookingWindowError, SlotUnavailableError } from "@/core/errors/domain-errors";
import { bookingArea } from "@/core/catalog/rules";
import { addDays, bookingWindow, shopDateOf, shopWeekday } from "@/core/scheduling/availability";
import type { ICustomerRepository } from "@/application/ports/repositories/customer-repository";
import { type AvailabilityDeps, type BarberSlots, findFreeSlotsByBarber, loadBookableServices } from "./availability";
import type { BookingResult } from "./create-appointment";
import type { SlotAlternatives } from "./get-available-slots";

import { findEffectiveHours } from "../agenda/effective-hours";

export interface PanelSlotsInput {
  barberId: string | null;
  serviceIds: readonly string[];
  date: string;
}

export interface BookFromPanelInput {
  barberId: string | null;
  serviceIds: readonly string[];
  customer: { name: string; phone?: string };
  start: Date;
}

export interface BookFromPanelDeps extends AvailabilityDeps {
  customers: ICustomerRepository;
}

function unionSlots(byBarber: readonly BarberSlots[]): TimeSlot[] {
  const byStart = new Map(byBarber.flatMap((b) => b.slots).map((slot) => [slot.start.getTime(), slot]));
  return [...byStart.values()].sort((a, b) => a.start.getTime() - b.start.getTime());
}

/**
 * Reserva manual desde `/panel/reservar` (hecha por el dueño):
 * verifica que el horario esté libre (incluyendo atención inmediata hoy), nace siempre CONFIRMED,
 * permite clientes de paso sin celular y no aplica el tope público de 2 citas por celular.
 */
export class BookFromPanelUseCase {
  constructor(private readonly deps: BookFromPanelDeps) {}

  async availableSlots(input: PanelSlotsInput): Promise<{ slots: TimeSlot[]; closed: boolean; alternatives?: SlotAlternatives }> {
    const services = await loadBookableServices(this.deps.services, input.serviceIds);
    const area = bookingArea(services);
    const duration = totalDuration(services, area);
    const byBarber = await findFreeSlotsByBarber(this.deps, input.barberId, input.date, duration, area, { immediate: true });
    const hours = await Promise.all(byBarber.map((b) => findEffectiveHours(this.deps.schedule, b.barberId, shopWeekday(input.date))));
    const closed = hours.every((day) => day.length === 0);
    const slots = unionSlots(byBarber);
    if (slots.length > 0) return { slots, closed };

    let otherBarbers: SlotAlternatives["otherBarbers"] = [];
    if (input.barberId) {
      const others = (await findFreeSlotsByBarber(this.deps, null, input.date, duration, area, { immediate: true })).filter(
        (b) => b.barberId !== input.barberId && b.slots.length > 0,
      );
      otherBarbers = others.map(({ barberId, name, slots: free }) => ({ barberId, name, slots: free }));
    }

    const last = shopDateOf(bookingWindow(this.deps.now(), 0).notAfter);
    for (let date = addDays(input.date, 1); date <= last; date = addDays(date, 1)) {
      const nextSlots = unionSlots(await findFreeSlotsByBarber(this.deps, input.barberId, date, duration, area, { immediate: true }));
      if (nextSlots.length > 0) return { slots, closed, alternatives: { otherBarbers, nextFree: { date, slots: nextSlots } } };
    }
    return { slots, closed, alternatives: { otherBarbers, nextFree: null } };
  }

  async execute(input: BookFromPanelInput): Promise<BookingResult & { barberName: string }> {
    const services = await loadBookableServices(this.deps.services, input.serviceIds);
    const area = bookingArea(services);
    const duration = totalDuration(services, area);
    const now = this.deps.now();
    const { notBefore, notAfter } = bookingWindow(now, 0);
    if (input.start < notBefore || input.start > notAfter) {
      throw new BookingWindowError("La hora elegida está fuera del plazo de reserva.");
    }

    const byBarber = await findFreeSlotsByBarber(
      this.deps,
      input.barberId,
      shopDateOf(input.start),
      duration,
      area,
      { immediate: true },
    );
    const candidates = byBarber
      .filter((b) => b.slots.some((slot) => slot.start.getTime() === input.start.getTime()))
      .sort((a, b) => b.slots.length - a.slots.length);
    if (candidates.length === 0) throw new SlotUnavailableError();

    const customer = await this.findOrCreateCustomer(input.customer);
    const lines = services.map((s) => ({
      serviceId: s.id,
      name: s.name,
      durationMinutes: s.durationMinutes,
      priceCents: s.priceCents,
    }));

    const slot = TimeSlot.ofMinutes(input.start, duration);
    const options = await Promise.all(
      candidates.map(async ({ barberId, name, isOwner }) => ({
        barberId,
        name,
        isOwner,
        displacing: (await this.deps.appointments.findByBarberInRange(barberId, slot)).filter(
          (a) => a.status === AppointmentStatus.AT_RISK,
        ),
      })),
    );
    options.sort((a, b) => a.displacing.length - b.displacing.length || Number(a.isOwner) - Number(b.isOwner));

    for (const { barberId, name, displacing } of options) {
      const appointment = Appointment.bookConfirmed({
        id: crypto.randomUUID(),
        barberId,
        customerId: customer.id,
        customerName: input.customer.name.trim(),
        start: input.start,
        services: lines,
        area,
        products: [],
        source: "PANEL",
      });
      try {
        await this.deps.appointments.save(appointment, displacing);
        return { appointment, barberName: name, displaced: displacing.map((a) => a.changeStatus(AppointmentStatus.EXPIRED)) };
      } catch (error) {
        if (!(error instanceof SlotUnavailableError)) throw error;
      }
    }
    throw new SlotUnavailableError();
  }

  private async findOrCreateCustomer(input: { name: string; phone?: string }): Promise<Customer> {
    const raw = input.phone?.trim() ?? "";
    if (!raw) {
      const id = crypto.randomUUID();
      return this.deps.customers.save({ id, name: input.name.trim(), phone: null });
    }
    const phone = normalizePhone(raw);
    const existing = await this.deps.customers.findByPhone(phone);
    if (existing) return existing;
    return this.deps.customers.save({ id: crypto.randomUUID(), name: input.name.trim(), phone });
  }
}
