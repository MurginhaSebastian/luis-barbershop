import { Appointment, type AppointmentSource, AppointmentStatus, type ProductLine, totalDuration } from "@/core/entities/appointment";
import { type Customer, normalizePhone } from "@/core/entities/customer";
import { TimeSlot } from "@/core/entities/time-slot";
import {
  BookingWindowError,
  InvalidAppointmentError,
  NotFoundError,
  SlotUnavailableError,
  TooManyActiveAppointmentsError,
} from "@/core/errors/domain-errors";
import { bookingArea } from "@/core/catalog/rules";
import { bookingWindow, shopDateOf } from "@/core/scheduling/availability";
import { MAX_ACTIVE_APPOINTMENTS_PER_CUSTOMER } from "@/core/scheduling/booking-policy";
import type { ICustomerRepository } from "@/application/ports/repositories/customer-repository";
import type { IProductRepository } from "@/application/ports/repositories/product-repository";
import { type AvailabilityDeps, findFreeSlotsByBarber, loadBookableServices } from "./availability";

export interface CreateAppointmentInput {
  /** null = sin preferencia: se asigna el barbero libre con menos carga ese día. */
  barberId: string | null;
  serviceIds: readonly string[];
  allowConsultation?: boolean;
  pendingService?: boolean;
  notes?: string;
  products?: readonly { productId: string; quantity: number }[];
  customer: { name: string; phone: string };
  start: Date;
  source?: AppointmentSource;
}

export interface BookingResult {
  appointment: Appointment;
  /** Citas en riesgo de otros clientes cuyo hueco tomó esta reserva: ya vencieron y falta avisarles. */
  displaced: Appointment[];
}

export interface CreateAppointmentDeps extends AvailabilityDeps {
  customers: ICustomerRepository;
  products: IProductRepository;
}

export class CreateAppointmentUseCase {
  constructor(private readonly deps: CreateAppointmentDeps) {}

  async execute(input: CreateAppointmentInput): Promise<BookingResult> {
    if (input.pendingService && (input.source !== "WHATSAPP" || input.serviceIds.length > 0)) {
      throw new InvalidAppointmentError("El turno por definir solo admite una reserva individual de barbería sin servicio seleccionado.");
    }
    const services = input.pendingService ? [] : await loadBookableServices(this.deps.services, input.serviceIds, input.allowConsultation);
    const area = input.pendingService ? "barberia" : bookingArea(services);
    const bookedAt = this.deps.now();

    const { notBefore, notAfter } = bookingWindow(bookedAt);
    if (input.start < notBefore || input.start > notAfter) {
      throw new BookingWindowError("La hora elegida está fuera del plazo de reserva.");
    }

    // Exigir que el inicio sea uno de los huecos libres cubre a la vez horario, alineación y solapes.
    const byBarber = await findFreeSlotsByBarber(
      this.deps,
      input.barberId,
      shopDateOf(input.start),
      totalDuration(services, area),
      area,
      { now: bookedAt, primaryAreaOnly: input.source === "WHATSAPP" },
    );
    const candidates = byBarber
      .filter((b) => b.slots.some((slot) => slot.start.getTime() === input.start.getTime()))
      .sort((a, b) => b.slots.length - a.slots.length);
    if (candidates.length === 0) throw new SlotUnavailableError();

    const products = await this.loadProductLines(input.products ?? []);
    const customer = await this.findOrCreateCustomer(input.customer);
    // shortcut: dos reservas simultáneas del mismo celular podrían pasar el límite; bloquear por cliente si se abusa.
    const upcoming = await this.deps.appointments.findByCustomerFrom(customer.id, this.deps.now());
    // Las citas en riesgo no cuentan: igual que en la agenda, su hueco ya está libre para otros.
    if (upcoming.filter((a) => a.blocksSchedule()).length >= MAX_ACTIVE_APPOINTMENTS_PER_CUSTOMER) {
      throw new TooManyActiveAppointmentsError(MAX_ACTIVE_APPOINTMENTS_PER_CUSTOMER);
    }

    const lines = services.map((s) => ({
      serviceId: s.id,
      name: s.name,
      durationMinutes: s.durationMinutes,
      priceCents: s.priceCents,
    }));

    // Las citas en riesgo no ocupan agenda: el hueco aparece libre, pero tomarlo desplaza a su cliente.
    const slot = TimeSlot.ofMinutes(input.start, totalDuration(services, area));
    const options = await Promise.all(
      candidates.map(async ({ barberId, isOwner }) => ({
        barberId,
        isOwner,
        displacing: (await this.deps.appointments.findByBarberInRange(barberId, slot)).filter(
          (a) => a.status === AppointmentStatus.AT_RISK,
        ),
      })),
    );
    // Sin preferencia: antes no desplazar a nadie, luego no-dueño antes que dueño (el orden es estable: más huecos primero).
    options.sort((a, b) => a.displacing.length - b.displacing.length || Number(a.isOwner) - Number(b.isOwner));

    for (const { barberId, displacing } of options) {
      const appointment = Appointment.book({
        id: crypto.randomUUID(),
        barberId,
        customerId: customer.id,
        customerName: input.customer.name.trim(),
        start: input.start,
        bookedAt,
        services: lines,
        products,
        source: input.source,
        area,
        isServicePendingDefinition: input.pendingService,
        notes: input.notes?.trim() || null,
      });
      try {
        await this.deps.appointments.save(appointment, displacing);
        return { appointment, displaced: displacing.map((a) => a.changeStatus(AppointmentStatus.EXPIRED)) };
      } catch (error) {
        // Otra reserva ganó ese hueco justo ahora: sin preferencia, aún puede atenderle otro barbero.
        if (!(error instanceof SlotUnavailableError)) throw error;
      }
    }
    throw new SlotUnavailableError();
  }

  private async loadProductLines(items: readonly { productId: string; quantity: number }[]): Promise<ProductLine[]> {
    if (items.length === 0) return [];
    const found = await this.deps.products.findByIds(items.map((i) => i.productId));
    return items.map(({ productId, quantity }) => {
      const product = found.find((p) => p.id === productId);
      if (!product?.active) throw new NotFoundError("Producto");
      return { productId, name: product.name, quantity, unitPriceCents: product.priceCents };
    });
  }

  private async findOrCreateCustomer(input: { name: string; phone: string }): Promise<Customer> {
    const phone = normalizePhone(input.phone);
    const existing = await this.deps.customers.findByPhone(phone);
    if (existing) return existing;
    return this.deps.customers.save({ id: crypto.randomUUID(), name: input.name.trim(), phone });
  }
}
