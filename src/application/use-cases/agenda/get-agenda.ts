import { CONSULTATION_CUT_ID } from "@/core/entities/catalog";
import type { IAppointmentRepository } from "@/application/ports/repositories/appointment-repository";
import type { IBarberRepository } from "@/application/ports/repositories/barber-repository";
import type { IConfirmationRepository } from "@/application/ports/repositories/confirmation-repository";
import type { ICustomerRepository } from "@/application/ports/repositories/customer-repository";
import type { IScheduleRepository } from "@/application/ports/repositories/schedule-repository";
import { type Appointment, type AppointmentSource, AppointmentStatus } from "@/core/entities/appointment";
import { TimeSlot } from "@/core/entities/time-slot";
import { addDays, shopDateOf, shopDayRange, shopInstant, shopWeekday } from "@/core/scheduling/availability";
import type { StaffSession } from "@/core/entities/staff-access";

import { findEffectiveHours } from "./effective-hours";

/** Lo que el barbero necesita ver de una cita, en datos planos para la pantalla. */
export interface AgendaItem {
  id: string;
  start: string;
  end: string;
  actualStart?: string;
  actualEnd?: string;
  autoClosed?: boolean;
  needsServiceAssignment?: boolean;
  notes?: string;
  status: AppointmentStatus;
  customerName: string;
  phone: string;
  barberName: string;
  services: string[];
  products: string[];
  totalCents: number;
  priceOnSite?: true;
  groupLabel?: string;
  groupId?: string;
  staffId?: string;
  source?: AppointmentSource;
  /** Si está pendiente de confirmar por WhatsApp: hasta cuándo (ISO). Después queda en riesgo. */
  confirmBy?: string;
}

/** Un tramo del día, en ISO. */
export interface Interval {
  start: string;
  end: string;
}

export interface ProjectedWaiting extends Interval {
  id: string; staffId: string; barberName: string; customerName: string; durationMinutes: number;
}

export interface Agenda {
  waiting?: ProjectedWaiting[];
  /** Todas las citas futuras que aún nadie ha confirmado, de cualquier día. */
  pending: AgendaItem[];
  view: AgendaView;
  /** Fechas visibles "YYYY-MM-DD", en orden (1, 7 o 35/42). */
  days: string[];
  /** Citas que se cruzan con el rango visible, en cualquier estado, ordenadas por inicio. */
  items: AgendaItem[];
  /** Tramos de apertura de cada día visible. */
  open: (Interval & { date: string })[];
  /** Bloqueos del rango por barbero activo (los de toda la barbería aparecen en cada uno). */
  blocks: (Interval & { barberName: string })[];
  /** Nombres de los barberos activos, tengan o no citas en el rango. */
  activeBarbers: string[];
}

export type AgendaView = "dia" | "semana" | "mes";
export type PersonalCalendarItem = Pick<AgendaItem, "id" | "start" | "end" | "status" | "customerName" | "barberName" | "services" | "groupLabel" | "actualStart" | "actualEnd" | "autoClosed" | "needsServiceAssignment" | "notes">;
export type CalendarAgenda = Pick<Agenda, "view" | "days" | "open" | "blocks" | "activeBarbers" | "waiting"> & { items: PersonalCalendarItem[] };

/** Lunes (inclusive) de la semana de esa fecha. */
const mondayOf = (date: string) => addDays(date, -((shopWeekday(date) + 6) % 7));

/** Una reserva de paso sin celular guarda un marcador interno único: en la agenda sale vacío. */
const numericPhone = (phone: string | null | undefined) => (phone && /^\d+$/.test(phone) ? phone : "");

function actualAttendance(appointment: Appointment): Pick<AgendaItem, "actualStart" | "actualEnd"> {
  const start = appointment.startedAt ?? appointment.slot.start;
  const end = appointment.completedAt;
  return appointment.status === AppointmentStatus.COMPLETED && end && end > start
    ? { actualStart: start.toISOString(), actualEnd: end.toISOString() } : {};
}

function visibleDays(date: string, view: AgendaView): string[] {
  if (view === "dia") return [date];
  let first = mondayOf(date);
  let last = addDays(first, 6);
  if (view === "mes") {
    const monthStart = `${date.slice(0, 8)}01`;
    const monthEnd = addDays(`${addDays(`${date.slice(0, 8)}28`, 4).slice(0, 8)}01`, -1);
    first = mondayOf(monthStart);
    last = addDays(mondayOf(monthEnd), 6);
  }
  const days: string[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) days.push(d);
  return days;
}

export interface GetAgendaDeps {
  appointments: IAppointmentRepository;
  customers: ICustomerRepository;
  barbers: IBarberRepository;
  confirmations: IConfirmationRepository;
  schedule: IScheduleRepository;
  now: () => Date;
  closeDueTurns?: (now: Date, staffId?: string) => Promise<number>;
  projectWaiting?: (now: Date) => Promise<ProjectedWaiting[]>;
}

export class GetAgendaUseCase {
  constructor(private readonly deps: GetAgendaDeps) {}

  /** Calendario personal sin teléfonos, importes ni consultas de citas ajenas. */
  async executePersonal(actor: StaffSession & { name: string }, date: string, view: "dia" | "semana"): Promise<CalendarAgenda> {
    await this.deps.closeDueTurns?.(this.deps.now(), actor.staffId);
    const days = visibleDays(date, view);
    const range = TimeSlot.create(shopDayRange(days[0]).start, shopDayRange(days[days.length - 1]).end);
    const weekdays = [...new Set(days.map(shopWeekday))];
    const [appointments, blocks, hours] = await Promise.all([
      this.deps.appointments.findByBarberInRange(actor.staffId, range),
      this.deps.schedule.findBlocks(actor.staffId, range),
      Promise.all(weekdays.map((weekday) => findEffectiveHours(this.deps.schedule, actor.staffId, weekday))),
    ]);
    const projected = days.includes(shopDateOf(this.deps.now())) ? await this.deps.projectWaiting?.(this.deps.now()) : undefined;
    return {
      view, days, activeBarbers: [actor.name],
      ...(projected && { waiting: projected.filter((item) => item.staffId === actor.staffId) }),
      items: appointments.filter((a) => a.barberId === actor.staffId && a.slot.overlaps(range))
        .toSorted((a, b) => a.slot.start.getTime() - b.slot.start.getTime())
        .map((a) => ({
          id: a.id, start: a.slot.start.toISOString(), end: a.slot.end.toISOString(), status: a.status,
          ...actualAttendance(a), ...(a.autoClosed && { autoClosed: true }), ...(a.needsServiceAssignment && { needsServiceAssignment: true }), ...(a.notes && { notes: a.notes }),
          customerName: a.customerName, barberName: actor.name, services: a.isServicePendingDefinition ? ["Por definir"] : a.services.map((line) => line.name),
          ...(a.groupId && { groupLabel: "Grupo" }),
        })),
      blocks: blocks.map((b) => ({ barberName: actor.name, start: b.start.toISOString(), end: b.end.toISOString() })),
      open: days.flatMap((day) => hours[weekdays.indexOf(shopWeekday(day))].map((hour) => ({
        date: day, start: shopInstant(day, hour.openMinute).toISOString(), end: shopInstant(day, hour.closeMinute).toISOString(),
      }))),
    };
  }

  async execute({ date, view = "dia" }: { date: string; view?: AgendaView }): Promise<Agenda> {
    await this.deps.closeDueTurns?.(this.deps.now());
    const days = visibleDays(date, view);
    const range = TimeSlot.create(shopDayRange(days[0]).start, shopDayRange(days[days.length - 1]).end);
    const [pending, atRisk, inRange] = await Promise.all([
      this.deps.appointments.findByStatusFrom(AppointmentStatus.PENDING, this.deps.now()),
      this.deps.appointments.findByStatusFrom(AppointmentStatus.AT_RISK, this.deps.now()),
      this.deps.appointments.findInRange(range),
    ]);
    const all = [...pending, ...atRisk, ...inRange];
    const [customers, barbers, confirmations] = await Promise.all([
      this.deps.customers.findByIds([...new Set(all.map((a) => a.customerId))]),
      this.deps.barbers.findByIds([...new Set(all.map((a) => a.barberId))]),
      this.deps.confirmations.findByAppointments(
        all.filter((a) => a.status === AppointmentStatus.PENDING).map((a) => a.id),
      ),
    ]);

    const groups = new Map<string, Appointment[]>();
    for (const item of inRange) if (item.groupId) groups.set(item.groupId, [...(groups.get(item.groupId) ?? []), item]);
    const groupLabel = (item: Appointment) => {
      if (!item.groupId) return undefined;
      const group = groups.get(item.groupId)?.sort((a, b) => a.slot.start.getTime() - b.slot.start.getTime() || a.id.localeCompare(b.id));
      return group && group.length > 1 ? `Grupo ${group.findIndex((member) => member.id === item.id) + 1}/${group.length}` : undefined;
    };
    const toItems = (appointments: Appointment[]): AgendaItem[] =>
      appointments
        .toSorted((a, b) => a.slot.start.getTime() - b.slot.start.getTime())
        .map((a) => ({
          id: a.id,
          start: a.slot.start.toISOString(),
          end: a.slot.end.toISOString(),
          status: a.status,
          ...actualAttendance(a), ...(a.autoClosed && { autoClosed: true }), ...(a.needsServiceAssignment && { needsServiceAssignment: true }), ...(a.notes && { notes: a.notes }),
          staffId: a.barberId, source: a.source,
          customerName: a.customerName,
          phone: numericPhone(customers.find((c) => c.id === a.customerId)?.phone),
          barberName: barbers.find((b) => b.id === a.barberId)?.name ?? "",
          services: a.isServicePendingDefinition ? ["Por definir"] : a.services.map((s) => s.name),
          ...(a.groupId && { groupId: a.groupId, groupLabel: groupLabel(a) }),
          ...(a.isServicePendingDefinition && { priceOnSite: true }),
          products: a.products.map((p) => `${p.quantity} × ${p.name}`),
          totalCents: a.totalCents,
          ...(a.services.some((service) => service.serviceId === CONSULTATION_CUT_ID) && { priceOnSite: true }),
          ...(a.status === AppointmentStatus.PENDING && {
            confirmBy: confirmations.find((c) => c.appointmentId === a.id)?.confirmBy.toISOString(),
          }),
        }));

    const weekdays = [...new Set(days.map(shopWeekday))];
    const [hoursByWeekday, activeBarbers] = await Promise.all([
      Promise.all(weekdays.map((w) => this.deps.schedule.findBusinessHours(w))),
      this.deps.barbers.findAllActive(),
    ]);
    const open = days.flatMap((d) =>
      hoursByWeekday[weekdays.indexOf(shopWeekday(d))].map((h) => ({
        date: d,
        start: shopInstant(d, h.openMinute).toISOString(),
        end: shopInstant(d, h.closeMinute).toISOString(),
      })),
    );
    const blocks = await Promise.all(
      activeBarbers.map(async (barber) =>
        (await this.deps.schedule.findBlocks(barber.id, range)).map((b) => ({
          barberName: barber.name,
          start: b.start.toISOString(),
          end: b.end.toISOString(),
        })),
      ),
    );
    const projected = days.includes(shopDateOf(this.deps.now())) ? await this.deps.projectWaiting?.(this.deps.now()) : undefined;
    return {
      ...(projected && { waiting: projected }),
      pending: toItems([...pending, ...atRisk]),
      view,
      days,
      items: toItems(inRange),
      open,
      blocks: blocks.flat(),
      activeBarbers: activeBarbers.map((b) => b.name),
    };
  }
}
