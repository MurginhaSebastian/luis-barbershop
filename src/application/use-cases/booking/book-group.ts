import { Appointment, type AppointmentSource, AppointmentStatus } from "@/core/entities/appointment";
import { CONSULTATION_CUT_ID, type Service, type ServiceArea } from "@/core/entities/catalog";
import { normalizePhone } from "@/core/entities/customer";
import { TimeSlot } from "@/core/entities/time-slot";
import { InvalidAppointmentError, SlotUnavailableError } from "@/core/errors/domain-errors";
import { shopDateOf } from "@/core/scheduling/availability";
import type { ICustomerRepository } from "@/application/ports/repositories/customer-repository";
import { type AvailabilityDeps, findFreeSlotsByBarber } from "./availability";

export interface GroupBookingInput {
  customer: { name: string; phone: string | null };
  area: ServiceArea;
  mode: "parallel" | "sequential";
  people: { name?: string; serviceId?: string | null }[];
  barberId?: string | null;
  start: Date;
  source?: Extract<AppointmentSource, "PANEL" | "WHATSAPP">;
}

interface GroupDeps extends AvailabilityDeps {
  customers: ICustomerRepository;
  saveMany(entries: readonly { appointment: Appointment; displacing: Appointment[] }[]): Promise<void>;
}

interface GroupPerson {
  customerName: string;
  serviceName: string;
  service: Service | null;
  durationMinutes: number;
  isServicePendingDefinition: boolean;
}

interface GroupMember extends GroupPerson {
  barberId: string;
  barberName: string;
  start: Date;
  end: Date;
}

/** Asignación de profesionales distintos sin perder una combinación válida por elegir el primero. */
export function assignParallel<T extends { barberId: string }>(options: readonly (readonly T[])[]): T[] | null {
  const assign = (index: number, selected: T[]): T[] | null => {
    if (index === options.length) return selected;
    for (const option of options[index]) {
      if (selected.some((member) => member.barberId === option.barberId)) continue;
      const next = assign(index + 1, [...selected, option]);
      if (next) return next;
    }
    return null;
  };
  return assign(0, []);
}

export function pendingDuration(services: readonly Service[], area: ServiceArea): number {
  const active = services.filter((service) => service.active && (service.area ?? "barberia") === area && service.id !== CONSULTATION_CUT_ID);
  const duration = Math.min(...active.map((service) => service.durationMinutes));
  if (!Number.isFinite(duration)) throw new InvalidAppointmentError("No hay un servicio base activo en esta área.");
  return duration;
}

export class BookGroupUseCase {
  constructor(private readonly deps: GroupDeps) {}

  async preview(input: GroupBookingInput): Promise<GroupMember[]> {
    const { people, area, customer, start, mode } = input;
    if (people.length < 1 || people.length > 5 || !customer.name.trim()) throw new InvalidAppointmentError("Indica entre 1 y 5 personas y un nombre.");
    const services = await this.deps.services.findAllActive();
    const members: GroupPerson[] = people.map((person, index) => {
      const service = person.serviceId ? services.find((item) => item.id === person.serviceId && item.active && (item.area ?? "barberia") === area && item.id !== CONSULTATION_CUT_ID) : null;
      if (person.serviceId && !service) throw new InvalidAppointmentError("El servicio no está disponible en esta área.");
      return {
        customerName: person.name?.trim() || (index === 0 ? customer.name.trim() : `${customer.name.trim()} · ${index + 1}`),
        serviceName: service?.name ?? "Por definir", service: service ?? null,
        durationMinutes: service?.durationMinutes ?? pendingDuration(services, area),
        isServicePendingDefinition: !service,
      };
    });
    const candidates = async (minutes: number, barberId: string | null) => {
      const slots = await findFreeSlotsByBarber(this.deps, barberId, shopDateOf(start), minutes, area, { immediate: input.source !== "WHATSAPP", primaryAreaOnly: true });
      return slots.filter((b) => b.slots.some((slot) => slot.start.getTime() === start.getTime())).sort((a, b) => Number(a.isOwner) - Number(b.isOwner));
    };
    const member = (person: GroupPerson, barber: { barberId: string; name: string }, at: Date): GroupMember => ({
      ...person, barberId: barber.barberId, barberName: barber.name, start: at, end: TimeSlot.ofMinutes(at, person.durationMinutes).end,
    });
    if (mode === "sequential") {
      const [barber] = await candidates(members.reduce((total, person) => total + person.durationMinutes, 0), input.barberId ?? null);
      if (!barber) throw new SlotUnavailableError();
      let at = start;
      return members.map((person) => { const next = member(person, barber, at); at = next.end; return next; });
    }
    const choices = await Promise.all(members.map((person, index) => candidates(person.durationMinutes, index === 0 ? input.barberId ?? null : null)));
    const selected = assignParallel(choices);
    if (!selected) throw new SlotUnavailableError();
    return members.map((person, index) => member(person, selected[index], start));
  }

  async execute(input: GroupBookingInput): Promise<{ appointments: Appointment[]; displaced: Appointment[] }> {
    const members = await this.preview(input);
    const phone = input.customer.phone ? normalizePhone(input.customer.phone) : null;
    const existing = phone ? await this.deps.customers.findByPhone(phone) : null;
    const customer = existing ?? await this.deps.customers.save({ id: crypto.randomUUID(), name: input.customer.name.trim(), phone });
    const groupId = members.length > 1 ? crypto.randomUUID() : null;
    const appointments = members.map((member) => Appointment.restore({
      id: crypto.randomUUID(), groupId, barberId: member.barberId, customerId: customer.id, customerName: member.customerName,
      slot: TimeSlot.create(member.start, member.end), status: AppointmentStatus.CONFIRMED, source: input.source ?? "PANEL",
      services: member.service ? [{ serviceId: member.service.id, name: member.service.name, durationMinutes: member.durationMinutes, priceCents: member.service.priceCents }] : [],
      products: [], isServicePendingDefinition: member.isServicePendingDefinition,
    }));
    const taken = new Set<string>();
    const entries = [];
    for (const appointment of appointments) {
      const displaced = (await this.deps.appointments.findByBarberInRange(appointment.barberId, appointment.slot))
        .filter((other) => other.status === AppointmentStatus.AT_RISK && !taken.has(other.id));
      for (const other of displaced) taken.add(other.id);
      entries.push({ appointment, displacing: displaced });
    }
    await this.deps.saveMany(entries);
    return { appointments, displaced: entries.flatMap((entry) => entry.displacing.map((other) => other.changeStatus(AppointmentStatus.EXPIRED))) };
  }
}
