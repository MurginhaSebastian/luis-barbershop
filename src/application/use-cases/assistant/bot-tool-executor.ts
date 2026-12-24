import { z } from "zod";
import type { IAppointmentRepository } from "@/application/ports/repositories/appointment-repository";
import type { IBarberRepository } from "@/application/ports/repositories/barber-repository";
import type { ICustomerRepository } from "@/application/ports/repositories/customer-repository";
import type { IServiceRepository } from "@/application/ports/repositories/service-repository";
import type { IScheduleRepository } from "@/application/ports/repositories/schedule-repository";
import { isEarlyClosure } from "../agenda/early-closure";
import { shopDateTime, shopIso, shopTime, whatsappHours } from "@/application/shop-time";
import { type Appointment, AppointmentStatus, totalDuration } from "@/core/entities/appointment";
import { turnDurationMinutes } from "@/core/scheduling/turn-duration";
import { CONSULTATION_CUT_ID, primaryArea, type Barber } from "@/core/entities/catalog";
import { bookingArea } from "@/core/catalog/rules";
import { normalizePhone } from "@/core/entities/customer";
import { addDays, shopDateOf } from "@/core/scheduling/availability";
import { AFTERNOON_FROM_HOUR, CUSTOMER_CANCEL_MIN_MINUTES } from "@/core/scheduling/booking-policy";
import type { TimeSlot } from "@/core/entities/time-slot";
import { DomainError } from "@/core/errors/domain-errors";
import { loadBookableServices } from "../booking/availability";
import type { BookingConfirmationUseCase } from "../booking/booking-confirmation";
import type { BookGroupUseCase, GroupBookingInput } from "../booking/book-group";
import type { CreateAppointmentUseCase } from "../booking/create-appointment";
import type { GetAvailableSlotsUseCase } from "../booking/get-available-slots";
import type { ManagePushUseCase } from "../push/manage-push";
import { BOT_TOOLS, type BotToolName, isBotTool } from "./bot-tools";
import { HANDOFF_REPLY } from "./quick-replies";
import { cleanCapturedCustomerName } from "./booking-language";

export interface ToolCall {
  name: string;
  /** Lo que mandó el modelo, sin validar. */
  arguments: unknown;
}

export const FIRST_AVAILABLE_BARBER = "el primer barbero disponible";

/** Lo pone el servidor, nunca el modelo: el celular sale del remitente que Meta firmó. */
export interface ToolContext {
  verifiedPhone: string;
  now: Date;
  prepareBooking?: boolean;
  allowConsultation?: boolean;
  prepareCancellation?: boolean;
  /** Alcance de la baja cuando el cliente avisa expresamente que hoy no puede asistir. */
  todayOnly?: boolean;
}

export type ToolError =
  | "APPOINTMENT_PROPOSAL"
  | "CONSULTATION_INVITE"
  | "BOOKING_OFFER"
  | "HUMAN_HANDOFF"
  | "UNKNOWN_TOOL"
  | "INVALID_ARGUMENTS"
  | "DOMAIN_ERROR"
  /** No existe o es de otro número: la misma respuesta, para no revelar que existe. */
  | "APPOINTMENT_NOT_FOUND"
  | "NO_ACTIVE_APPOINTMENTS"
  /** No tiene nada por confirmar: ni pendientes, ni en riesgo, ni una vencida cuya hora tomó otro. */
  | "NO_APPOINTMENTS_TO_CONFIRM"
  /** Tiene varias citas y no dijo cuál: el modelo debe preguntarle (vienen en data.appointments). */
  | "MULTIPLE_APPOINTMENTS_FOUND"
  /** El nombre es un relleno ("Cliente"): el modelo debe preguntarlo antes de reservar. */
  | "CUSTOMER_NAME_REQUIRED"
  /** Estaba en riesgo y otro cliente tomó la hora: en data.nextSlots, las siguientes libres de ese día. */
  | "SLOT_ALREADY_TAKEN_BY_ANOTHER_CUSTOMER"
  | "CANCELLATION_TOO_LATE"
  | "APPOINTMENT_NOT_ACTIVE";

/**
 * Siempre JSON plano: ids y datos de las citas del propio cliente, nunca de otros. `failedNotices`: avisos al
 * barbero o a otros clientes que no salieron; la operación vale igual (el adaptador lo registra, no el modelo).
 */
export type ToolResult =
  | { ok: true; data: unknown; failedNotices?: number }
  | { ok: false; error: ToolError; message: string; data?: unknown };

export interface BotToolDeps {
  schedule?: Pick<IScheduleRepository, "findBlocksFrom">;
  services: IServiceRepository;
  barbers: IBarberRepository;
  customers: ICustomerRepository;
  appointments: IAppointmentRepository;
  availability: Pick<GetAvailableSlotsUseCase, "execute" | "alternatives">;
  moveIfCurrent?: (original: Appointment, target: TimeSlot, barberId?: string) => Promise<boolean>;
  booking: Pick<CreateAppointmentUseCase, "execute">;
  groupBooking?: Pick<BookGroupUseCase, "preview" | "available" | "execute">;
  changeGroup?: (members: readonly Appointment[], start: Date | null, now: Date, preview?: boolean) => Promise<boolean>;
  pendingSlot?: (appointment: Appointment, barberId: string, start: Date, now: Date) => Promise<TimeSlot | undefined>;
  confirmation: Pick<BookingConfirmationUseCase, "issue" | "confirm" | "cancel" | "notifyReleased">;
  push: Pick<ManagePushUseCase, "notifyNewBooking" | "notifyConfirmed" | "notifyCancelled">;
}

type AppointmentAction = { kind: "cancel" } | { kind: "edit"; start: string; barberId: string };
export type AppointmentProposal = AppointmentAction & {
  appointmentId: string;
  originalStart: string;
  originalBarber: string;
  originalStatus: AppointmentStatus;
  group?: { id: string; snapshots: { id: string; start: string; barberId: string; status: AppointmentStatus }[] };
  expiresAt: number;
};

type Args<T extends BotToolName> = z.infer<(typeof BOT_TOOLS)[T]["schema"]>;

export const CONSULTATION_INVITE = "Acércate a la barbería con una foto del corte y lo vemos contigo. Si prefieres, te puedo reservar una hora.";

const ACTIVE: readonly AppointmentStatus[] = [AppointmentStatus.PENDING, AppointmentStatus.CONFIRMED, AppointmentStatus.AT_RISK];

const GENERIC_NAMES = new Set(["cliente", "client", "usuario", "user", "sin nombre", "anonimo", "desconocido", "n/a", "na", "x", "xx", "nombre", "test", "prueba"]);
/** El modelo rellena con esto cuando no preguntó el nombre. */
export const isGenericName = (name: string): boolean => GENERIC_NAMES.has(name.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim());

const fail = (error: ToolError, message: string, data?: unknown): ToolResult => ({ ok: false, error, message, ...(data !== undefined && { data }) });
const done = (data: unknown, failedNotices: number): ToolResult => ({ ok: true, data, ...(failedNotices > 0 && { failedNotices }) });

/**
 * Ejecuta las herramientas que pide el asistente de IA con las mismas reglas que la web. Valida los argumentos
 * del modelo (frontera de confianza) y traduce los errores de negocio a resultados que el modelo puede explicar.
 */
export class BotToolExecutor {
  constructor(private readonly deps: BotToolDeps) {}

  async executeTool(call: ToolCall, context: ToolContext): Promise<ToolResult> {
    if (!isBotTool(call.name)) return fail("UNKNOWN_TOOL", `No existe la herramienta ${call.name}.`);
    const parsed = BOT_TOOLS[call.name].schema.safeParse(call.arguments ?? {});
    if (!parsed.success) return fail("INVALID_ARGUMENTS", z.prettifyError(parsed.error));
    try {
      return await this.run(call.name, parsed.data, context);
    } catch (error) {
      if (error instanceof DomainError) return fail("DOMAIN_ERROR", error.message);
      if (call.name === "reservar_cita") return fail("DOMAIN_ERROR", "No pude guardar la reserva en este momento. No está confirmada; revisemos el horario antes de volver a intentar.");
      throw error;
    }
  }

  async confirmEdit(context: ToolContext, proposal: AppointmentProposal): Promise<ToolResult> {
    if (proposal.expiresAt <= context.now.getTime()) return fail("DOMAIN_ERROR", "La propuesta venció. Indícame el cambio que deseas.");
    if (proposal.group) return this.confirmGroup(context, proposal);
    const found = await this.target(context, proposal.appointmentId, [ACTIVE], fail("APPOINTMENT_NOT_FOUND", "No encontré esa cita."));
    if ("result" in found) return found.result;
    const original = found.appointment;
    if (original.slot.start <= context.now || original.slot.start.toISOString() !== proposal.originalStart ||
        original.barberId !== proposal.originalBarber || original.status !== proposal.originalStatus) {
      return fail("APPOINTMENT_NOT_ACTIVE", "La cita cambió desde la propuesta. Revisa la cita vigente antes de confirmar.");
    }
    if (proposal.kind === "cancel") return this.cancel({ appointmentId: original.id }, context, original);
    const start = new Date(proposal.start);
    const slot = await this.editSlot(original, proposal.barberId, start, context.now);
    const barber = slot && await this.deps.barbers.findById(proposal.barberId);
    if (!slot || !await this.deps.moveIfCurrent?.(original, slot, proposal.barberId)) {
      return fail("DOMAIN_ERROR", "Ese horario ya no está disponible. Tu cita original sigue vigente.");
    }
    return done({ reply: "Listo, tu cita quedó reprogramada para el " + shopDateTime(start) + " con " + (barber?.name ?? "el profesional elegido") + "." }, 0);
  }

  private async editSlot(original: Appointment, barberId: string, start: Date, now: Date) {
    if (start <= now) return undefined;
    if (original.isServicePendingDefinition) return this.deps.pendingSlot?.(original, barberId, start, now);
    try {
      const slots = await this.deps.availability.execute({
        barberId, serviceIds: original.services.map((service) => service.serviceId), date: shopDateOf(start),
        ...(original.services.some((service) => service.serviceId === CONSULTATION_CUT_ID) && { allowConsultation: true }),
      }, now);
      const barber = await this.deps.barbers.findById(barberId);
      return slots.find((slot) => slot.start.getTime() === start.getTime() && slot.durationMinutes === turnDurationMinutes(original.slot.durationMinutes, barber ? primaryArea(barber) : "barberia"));
    } catch (error) {
      if (error instanceof DomainError) return undefined;
      throw error;
    }
  }

  private async prepareEdit(args: Args<"modificar_cita">, context: ToolContext): Promise<ToolResult> {
    if (args.groupId) return this.prepareGroup(args.groupId, context, args);
    const found = context.todayOnly ? await this.todayTarget(args.appointmentId, context, "edit")
      : await this.target(context, args.appointmentId, [ACTIVE], fail("APPOINTMENT_NOT_FOUND", "No encontré una cita activa para este número."));
    if ("result" in found) return found.result;
    const original = found.appointment;
    if (original.slot.start <= context.now || original.status === AppointmentStatus.AT_RISK) {
      return fail("APPOINTMENT_NOT_ACTIVE", "Luis debe revisar esta cita antes de cambiarla.");
    }
    const barberId = args.barberId ?? original.barberId;
    const start = new Date((args.date ?? shopDateOf(original.slot.start)) + "T" + (args.time ?? shopTime(original.slot.start)) + ":00-05:00");
    if (barberId === original.barberId && start.getTime() === original.slot.start.getTime()) {
      return fail("INVALID_ARGUMENTS", "¿Qué barbero, día u hora quieres cambiar?");
    }
    const slot = await this.editSlot(original, barberId, start, context.now);
    const barber = slot && await this.deps.barbers.findById(barberId);
    if (!barber) return fail("DOMAIN_ERROR", "Ese horario no está disponible. Tu cita original sigue vigente.");
    return this.proposal(original, {
      kind: "edit", start: start.toISOString(), barberId,
    }, context.now, "¿Confirmas cambiar tu cita de " + original.services.map((service) => service.name).join(" + ") +
      " para el " + shopDateTime(start) + " con " + barber.name + "?");
  }

  private proposal(original: Appointment, action: AppointmentAction, now: Date, reply: string): ToolResult {
    const proposal: AppointmentProposal = {
      ...action, appointmentId: original.id, originalStart: original.slot.start.toISOString(),
      originalBarber: original.barberId, originalStatus: original.status, expiresAt: now.getTime() + 30 * 60_000,
    };
    return fail("APPOINTMENT_PROPOSAL", reply, proposal);
  }

  private run(name: BotToolName, args: unknown, context: ToolContext): Promise<ToolResult> {
    switch (name) {
      case "listar_catalogo_y_mis_citas":
        return this.listActiveAppointments(context);
      case "consultar_huecos_dinamicos":
        return this.freeSlots(args as Args<typeof name>, context);
      case "invitar_a_barberia":
        return Promise.resolve(fail("CONSULTATION_INVITE", CONSULTATION_INVITE));
      case "consultar_huecos_grupales":
        return this.groupSlots(args as Args<typeof name>, context);
      case "reservar_cita":
        return this.book(args as Args<typeof name>, context);
      case "confirmar_asistencia":
        return this.confirm(args as Args<typeof name>, context);
      case "modificar_cita":
        return this.prepareEdit(args as Args<typeof name>, context);
      case "cancelar_cita":
        return this.cancel(args as Args<typeof name>, context);
      case "derivar_a_luis":
        return Promise.resolve(fail("HUMAN_HANDOFF", HANDOFF_REPLY));
    }
  }

  /** Código si la cita nace pendiente y avisos por WhatsApp. */
  private async book(args: Args<"reservar_cita">, context: ToolContext): Promise<ToolResult> {
    args = { ...args, customerName: cleanCapturedCustomerName(args.customerName) };
    if (args.customerName.length < 2 || isGenericName(args.customerName)) return fail("CUSTOMER_NAME_REQUIRED", "Pregúntale su nombre antes de reservar.");
    if (args.group) return this.bookGroup(args, context);
    if (!!args.pendingService !== (args.serviceIds.length === 0)) return fail("INVALID_ARGUMENTS", "Elige un servicio o confirma que lo definirá después.");
    const allowConsultation = context.allowConsultation ?? false;
    if (args.pendingService && args.barberId) {
      const barber = await this.deps.barbers.findById(args.barberId);
      if (barber && primaryArea(barber) === "spa") return fail("INVALID_ARGUMENTS", "¿Qué servicio de Spa deseas? Necesito saberlo para reservar.");
    }
    if (context.prepareBooking) {
      const start = new Date(args.startTime);
      const date = shopDateOf(start);
      const [services, barbers] = await Promise.all([
        args.pendingService ? Promise.resolve([]) : loadBookableServices(this.deps.services, args.serviceIds, allowConsultation),
        this.deps.barbers.findAllActive(),
      ]);
      const area = bookingArea(services);
      const candidates = barbers.filter((barber) => barber.active && primaryArea(barber) === area && (!args.barberId || barber.id === args.barberId));
      const options = await Promise.all(candidates.map(async (barber) => ({ barber, slots: await this.deps.availability.execute({ barberId: barber.id, serviceIds: args.serviceIds, date, allowConsultation, pendingService: args.pendingService }, context.now) })));
      const selected = options.filter(({ slots }) => slots.some((slot) => slot.start.getTime() === start.getTime() && start > context.now))
        .sort((a, b) => Number(!!a.barber.isOwner) - Number(!!b.barber.isOwner) || b.slots.length - a.slots.length)[0];
      if (!selected) return fail("DOMAIN_ERROR", "Esa hora ya no está libre. Consulta los horarios cercanos.");
      const price = args.pendingService || services.some((service) => service.id === CONSULTATION_CUT_ID) ? "A definir según el corte" : formatPrice(services.reduce((sum, service) => sum + service.priceCents, 0));
      return fail("BOOKING_OFFER", [
        "¿Confirmas esta reserva?",
        "Servicio: " + (args.pendingService ? "Elige el corte con tu barbero" : services.map((s) => s.name).join(" + ")),
        "Precio: " + price,
        "Profesional: " + selected.barber.name,
        "Fecha: " + bookingWhen(start, context.now),
        "Nombre: " + args.customerName,
        ...(args.pendingService ? ["Si también buscas barba, diseño o combo, avísame porque toma más tiempo."] : args.notes ? ["Nota para el barbero: " + args.notes] : []),
        "¿Sí o prefieres otro profesional?",
      ].join("\n"), { booking: { ...args, barberId: selected.barber.id }, allowConsultation });
    }
    const names = await this.deps.barbers.findAllActive();
    const { appointment: created, displaced } = await this.deps.booking.execute({
      source: "WHATSAPP",
      barberId: args.barberId ?? null,
      serviceIds: args.serviceIds,
      pendingService: args.pendingService,
      notes: args.notes,
      ...(allowConsultation && { allowConsultation }),
      customer: { name: args.customerName, phone: context.verifiedPhone },
      start: new Date(args.startTime),
    });
    const appointment = await this.persisted(created);
    if (!appointment) return fail("DOMAIN_ERROR", "No pude verificar que se guardó la reserva. Revisaremos la agenda antes de intentar otra vez.");
    const failed = await notices([
      // Sin código, el ciclo de -35 / -15 min no la vería: quedaría pendiente para siempre.
      () => this.deps.confirmation.issue(appointment).then(() => ({ failed: 0 })),
      () => this.deps.push.notifyNewBooking(appointment),
      () => this.deps.confirmation.notifyReleased(displaced),
    ]);
    const [view] = await this.views([appointment], names);
    const next =
      appointment.status === AppointmentStatus.CONFIRMED
        ? "Quedó confirmada: faltan menos de 2 horas."
        : "Te escribiré 35 minutos antes por WhatsApp para que la confirmes.";
    const consultation = appointment.services.some((service) => service.serviceId === CONSULTATION_CUT_ID);
    const price = appointment.isServicePendingDefinition ? "A definir según el corte" : formatPrice(appointment.totalCents);
    const reply = consultation ? `Listo, te esperamos el ${bookingWhen(appointment.slot.start, context.now)}.`
      : `¡Listo, ${appointment.customerName}! Tu cita${appointment.isServicePendingDefinition ? " para elegir el corte" : ` de ${view.services.join(" + ")}`} con ${view.barberName} para ${bookingWhen(appointment.slot.start, context.now)} quedó separada. ${next}`;
    return done(
      { appointment: view, appointmentId: appointment.id, verifiedBooking: true, reply, next, customerName: appointment.customerName, ...(consultation
        ? { consultation: true }
        : { durationMinutes: appointment.slot.durationMinutes, price }) },
      failed,
    );
  }

  /** Confirma que la escritura devolvió una cita que realmente existe antes de anunciar éxito. */
  private async persisted(expected: Appointment): Promise<Appointment | null> {
    try {
      const stored = await this.deps.appointments.findById(expected.id);
      return stored && stored.customerId === expected.customerId && stored.barberId === expected.barberId &&
        stored.slot.start.getTime() === expected.slot.start.getTime() && ACTIVE.includes(stored.status) ? stored : null;
    } catch {
      return null;
    }
  }

  private groupInput(group: NonNullable<Args<"reservar_cita">["group"]>, args: { barberId?: string | null; startTime: string }, context: ToolContext, name: string): GroupBookingInput {
    return { ...group, customer: { name, phone: context.verifiedPhone }, barberId: args.barberId, start: new Date(args.startTime), source: "WHATSAPP" };
  }

  private async groupSlots(args: Args<"consultar_huecos_grupales">, context: ToolContext): Promise<ToolResult> {
    if (!this.deps.groupBooking) return fail("DOMAIN_ERROR", "La reserva grupal no está disponible.");
    if (args.group.area === "spa" && args.group.people.some((person) => !person.serviceId)) return fail("INVALID_ARGUMENTS", "Indica el servicio de Spa de cada persona antes de reservar.");
    const date = args.startTime ? shopDateOf(new Date(args.startTime)) : args.date ?? shopDateOf(context.now);
    const startTime = args.startTime ?? `${date}T00:00:00-05:00`;
    const plans = await this.deps.groupBooking.available(this.groupInput(args.group, { ...args, startTime }, context, "Grupo"), date);
    const ranked = args.startTime ? plans.toSorted((a, b) => Math.abs(a[0].start.getTime() - new Date(startTime).getTime()) - Math.abs(b[0].start.getTime() - new Date(startTime).getTime())) : plans;
    return done({ options: ranked.slice(0, 3).map((members) => members.map((member) => ({ ...member, start: shopIso(member.start), end: shopIso(member.end) }))) }, 0);
  }

  private async bookGroup(args: Args<"reservar_cita">, context: ToolContext): Promise<ToolResult> {
    if (!this.deps.groupBooking || !args.group) return fail("DOMAIN_ERROR", "La reserva grupal no está disponible.");
    if (args.group.area === "spa" && args.group.people.some((person) => !person.serviceId)) return fail("INVALID_ARGUMENTS", "Indica el servicio de Spa de cada persona antes de reservar.");
    const input = { ...this.groupInput(args.group, args, context, args.customerName), expectedBarberIds: args.expectedBarberIds, expectedDurations: args.expectedDurations };
    if (context.prepareBooking) {
      const members = await this.deps.groupBooking.preview(input);
      const summary = members.map((member) => `${member.customerName}: ${member.service ? `${member.serviceName} (${formatPrice(member.service.priceCents)})` : "elige el corte con su barbero"}, ${bookingWhen(member.start, context.now)} con ${member.barberName}`).join("; ");
      return fail("BOOKING_OFFER", `Puedo reservar ${members.length} turnos: ${summary}.${members.some((member) => !member.service) ? " Si también buscan barba, diseño o combo, avísame porque toma más tiempo." : ""} ¿Confirmas?`, { booking: { ...args, expectedBarberIds: members.map((member) => member.barberId), expectedDurations: members.map((member) => member.durationMinutes) } });
    }
    const names = await this.deps.barbers.findAllActive();
    const { appointments: created, displaced } = await this.deps.groupBooking.execute(input);
    const appointments = (await Promise.all(created.map((appointment) => this.persisted(appointment)))).filter((appointment): appointment is Appointment => appointment !== null);
    if (new Set(appointments.map((appointment) => appointment.id)).size !== args.group.people.length) return fail("DOMAIN_ERROR", "No pude verificar que se guardaron todos los turnos del grupo. Revisaremos la agenda antes de intentar otra vez.");
    const failed = await notices([...appointments.map((appointment) => () => this.deps.push.notifyNewBooking(appointment)), () => this.deps.confirmation.notifyReleased(displaced)]);
    const views = await this.views(appointments, names);
    return done({ group: views, appointmentIds: appointments.map((appointment) => appointment.id), verifiedBooking: true, customerName: args.customerName, reply: `¡Listo! Quedaron reservados los ${appointments.length} turnos: ${views.map((view) => `${view.when} con ${view.barberName}`).join("; ")}.` }, failed);
  }

  private async confirm(args: Args<"confirmar_asistencia">, context: ToolContext): Promise<ToolResult> {
    const target = await this.target(
      context,
      args.appointmentId,
      // Primero lo que se puede confirmar; si no hay, una vencida (solo vence tras estar en riesgo: se le dice que
      // otro tomó su hora) o una ya confirmada (se le dice que ya lo estaba).
      [[AppointmentStatus.PENDING, AppointmentStatus.AT_RISK], [AppointmentStatus.EXPIRED], [AppointmentStatus.CONFIRMED]],
      fail("NO_APPOINTMENTS_TO_CONFIRM", "No tienes ninguna cita pendiente por confirmar."),
    );
    if ("result" in target) return target.result;
    const outcome = await this.deps.confirmation.confirm(target.appointment);
    if (outcome.kind === "confirmed") {
      const failed = await notices([() => this.deps.push.notifyConfirmed(outcome.appointment)]);
      const [view] = await this.views([outcome.appointment]);
      return done({ appointment: view }, failed);
    }
    if (outcome.kind === "already-confirmed") {
      return done({ appointmentId: target.appointment.id, status: AppointmentStatus.CONFIRMED, note: "Ya estaba confirmada." }, 0);
    }
    if (outcome.kind === "slot-taken") {
      return fail("SLOT_ALREADY_TAKEN_BY_ANOTHER_CUSTOMER", "No confirmó a tiempo y otro cliente tomó esa hora.", {
        nextSlots: await this.nextSlots(target.appointment, context.now),
      });
    }
    return fail("APPOINTMENT_NOT_ACTIVE", "Esa cita ya no está activa.");
  }

  private async cancel(args: Args<"cancelar_cita">, context: ToolContext, snapshot?: Appointment): Promise<ToolResult> {
    if (args.groupId) return this.prepareGroup(args.groupId, context);
    const target = snapshot ? { appointment: snapshot } : context.todayOnly
      ? await this.todayTarget(args.appointmentId, context, "cancel")
      : await this.target(context, args.appointmentId, [ACTIVE], fail("NO_ACTIVE_APPOINTMENTS", "Este número no tiene citas activas."));
    if ("result" in target) return target.result;
    if (context.prepareCancellation) {
      const original = target.appointment;
      if (original.slot.start <= context.now) return fail("APPOINTMENT_NOT_ACTIVE", "Esa cita ya pasó.");
      return this.proposal(original, { kind: "cancel" }, context.now,
        "¿Confirmas cancelar tu cita del " + shopDateTime(original.slot.start) + "?");
    }
    const outcome = await this.deps.confirmation.cancel(target.appointment);
    if (outcome.kind === "cancelled") {
      const failed = await notices([() => this.deps.push.notifyCancelled(outcome.appointment)]);
      const [view] = await this.views([outcome.appointment]);
      return done({ appointmentId: outcome.appointment.id, status: AppointmentStatus.CANCELLED, appointment: view }, failed);
    }
    if (outcome.kind === "too-late") {
      return fail(
        "CANCELLATION_TOO_LATE",
        `Ya estaba confirmada y faltan menos de ${CUSTOMER_CANCEL_MIN_MINUTES} minutos: debe avisar directamente a la barbería.`,
      );
    }
    return fail("APPOINTMENT_NOT_ACTIVE", "Esa cita ya no está activa.");
  }

  private async prepareGroup(groupId: string, context: ToolContext, edit?: Args<"modificar_cita">): Promise<ToolResult> {
    const members = (await this.activeAppointments(context)).filter((appointment) => appointment.groupId === groupId);
    if (!members.length || members.some((member) => member.slot.start <= context.now)) return fail("APPOINTMENT_NOT_FOUND", "No encontré un grupo activo para este número.");
    if (edit?.barberId) return fail("INVALID_ARGUMENTS", "Para cambiar un profesional, elige el turno individual.");
    if (!edit && members.some((member) => !member.customerCanCancel(context.now))) return fail("CANCELLATION_TOO_LATE", "Algún turno ya está demasiado cerca. Contacta al local.");
    const first = members[0];
    const start = edit && new Date(`${edit.date ?? shopDateOf(first.slot.start)}T${edit.time ?? shopTime(first.slot.start)}:00-05:00`);
    if (start && start <= context.now) return fail("INVALID_ARGUMENTS", "Elige una hora futura.");
    if (this.deps.changeGroup && !await this.deps.changeGroup(members, start ?? null, context.now, true)) return fail("DOMAIN_ERROR", "No hay disponibilidad para todos esos turnos. El grupo conserva sus horas originales.");
    const action: AppointmentAction = start ? { kind: "edit", start: start.toISOString(), barberId: first.barberId } : { kind: "cancel" };
    const proposal: AppointmentProposal = { ...action, appointmentId: first.id, originalStart: first.slot.start.toISOString(), originalBarber: first.barberId, originalStatus: first.status, expiresAt: context.now.getTime() + 30 * 60_000, group: {
      id: groupId, snapshots: members.map((member) => ({ id: member.id, start: member.slot.start.toISOString(), barberId: member.barberId, status: member.status })),
    } };
    return fail("APPOINTMENT_PROPOSAL", start ? `¿Confirmas mover los ${members.length} turnos del grupo al ${shopDateTime(start)} conservando su distribución?` : `¿Confirmas cancelar los ${members.length} turnos del grupo?`, proposal);
  }

  private async confirmGroup(context: ToolContext, proposal: AppointmentProposal): Promise<ToolResult> {
    const group = proposal.group!;
    const members = (await this.activeAppointments(context)).filter((member) => member.groupId === group.id);
    if (members.length !== group.snapshots.length || members.some((member) => !group.snapshots.some((snapshot) => snapshot.id === member.id && snapshot.start === member.slot.start.toISOString() && snapshot.barberId === member.barberId && snapshot.status === member.status))) return fail("DOMAIN_ERROR", "El grupo cambió. Revisa los turnos vigentes.");
    const start = proposal.kind === "edit" ? new Date(proposal.start) : null;
    if (!await this.deps.changeGroup?.(members, start, context.now)) return fail("DOMAIN_ERROR", "No fue posible cambiar el grupo. Los turnos originales siguen vigentes.");
    const updated = (await Promise.all(members.map((member) => this.deps.appointments.findById(member.id)))).filter((member): member is Appointment => member !== null);
    const failed = start ? 0 : await notices(updated.map((member) => () => this.deps.push.notifyCancelled(member)));
    return done({ group: await this.views(updated), reply: start ? `Listo, reprogramé todo el grupo para el ${shopDateTime(start)}.` : "Listo, cancelé todos los turnos del grupo." }, failed);
  }

  private async todayTarget(appointmentId: string | undefined, context: ToolContext, action: "cancel" | "edit"): Promise<{ appointment: Appointment } | { result: ToolResult }> {
    const date = shopDateOf(context.now);
    const candidates = (await this.activeAppointments(context)).filter((appointment) =>
      appointment.slot.start > context.now && shopDateOf(appointment.slot.start) === date && (!appointmentId || appointment.id === appointmentId));
    if (candidates.length === 1) return { appointment: candidates[0] };
    if (candidates.length === 0) return { result: fail("NO_ACTIVE_APPOINTMENTS", "No encontré una cita pendiente de atender hoy en este número.") };
    const views = await this.views(candidates);
    const times = views.map((appointment) => whatsappHours(shopTime(new Date(appointment.startTime)))).join(" o ");
    return { result: fail("MULTIPLE_APPOINTMENTS_FOUND", `Tienes varias citas para hoy. ¿Cuál quieres ${action === "edit" ? "mover" : "cancelar"}, la de ${times}?`, { appointments: views }) };
  }

  /**
   * La cita sobre la que actuar, siempre del celular verificado. Con id, debe ser suya; sin id, la única del primer
   * grupo de estados que tenga alguna (si ninguno tiene, `none`). Con varias no se adivina: el modelo pregunta.
   */
  private async target(
    context: ToolContext,
    appointmentId: string | undefined,
    tiers: readonly (readonly AppointmentStatus[])[],
    none: ToolResult,
  ): Promise<{ appointment: Appointment } | { result: ToolResult }> {
    const customer = await this.deps.customers.findByPhone(normalizePhone(context.verifiedPhone));
    if (appointmentId) {
      const appointment = await this.deps.appointments.findById(appointmentId);
      return appointment && customer && appointment.customerId === customer.id
        ? { appointment }
        : { result: fail("APPOINTMENT_NOT_FOUND", "No encontramos esa cita entre las de este número.") };
    }
    const upcoming = customer ? await this.deps.appointments.findByCustomerFrom(customer.id, context.now) : [];
    const candidates =
      tiers
        .map((wanted) => upcoming.filter((a) => wanted.includes(a.status)))
        .find((found) => found.length > 0)
        ?.toSorted((a, b) => a.slot.start.getTime() - b.slot.start.getTime()) ?? [];
    if (candidates.length === 0) return { result: none };
    if (candidates.length > 1) {
      return {
        result: fail("MULTIPLE_APPOINTMENTS_FOUND", "Tiene varias citas: pregúntale cuál.", { appointments: await this.views(candidates) }),
      };
    }
    return { appointment: candidates[0] };
  }

  /** Las 3 siguientes horas libres de ese día, con los mismos servicios y barbero ([] si ya no se ofrecen). */
  private async nextSlots(appointment: Appointment, now: Date) {
    try {
      const slots = await this.deps.availability.execute({
        barberId: appointment.barberId,
        serviceIds: appointment.services.map((s) => s.serviceId),
        pendingService: appointment.isServicePendingDefinition,
        date: shopDateOf(appointment.slot.start),
        ...(appointment.services.some((service) => service.serviceId === CONSULTATION_CUT_ID) && { allowConsultation: true }),
      }, now);
      return slots.filter((s) => s.start > now).slice(0, 3).map(slotView);
    } catch (error) {
      if (error instanceof DomainError) return [];
      throw error;
    }
  }

  private async listActiveAppointments(context: ToolContext): Promise<ToolResult> {
    return { ok: true, data: { myActiveAppointments: await this.views(await this.activeAppointments(context)) } };
  }

  private async freeSlots(args: Args<"consultar_huecos_dinamicos">, context: ToolContext): Promise<ToolResult> {
    if (!args.serviceIds && args.barberId) {
      const requested = await this.deps.barbers.findById(args.barberId);
      if (requested?.areas?.[0] === "spa") return fail("INVALID_ARGUMENTS", "¿Qué servicio de Spa deseas? Así reviso la disponibilidad con ese profesional.");
    }
    const serviceIds = args.serviceIds ?? [];
    const services = args.serviceIds ? await loadBookableServices(this.deps.services, serviceIds, context.allowConsultation) : [];
    const query = { barberId: args.barberId ?? null, serviceIds, date: args.date, pendingService: !args.serviceIds, ...(context.allowConsultation && { allowConsultation: true }) };
    const closedToday = args.date === shopDateOf(context.now) && (await this.deps.schedule?.findBlocksFrom(context.now))
      ?.some((block) => isEarlyClosure(block, context.now));
    if (closedToday) {
      const alt = await this.deps.availability.alternatives(query, context.now);
      return { ok: true, data: {
        date: args.date, slots: [], closedToday: true, message: "Hoy ya cerramos el local.",
        alternatives: { otherBarbers: [], nextFree: alt.nextFree && { date: alt.nextFree.date, slots: alt.nextFree.slots.slice(0, args.limit ?? 3).map(slotView) } },
      } };
    }
    const all = await this.deps.availability.execute(query, context.now);
    // La franja se filtra aquí y no en el prompt: el modelo mezclaba horas de la mañana con las de la tarde.
    const slots = args.franja ? all.filter((s) => (Number(shopTime(s.start).slice(0, 2)) >= AFTERNOON_FROM_HOUR) === (args.franja === "tarde")) : all;
    const limit = args.limit ?? 3;
    const requested = args.time && clockMinutes(args.time);
    const distance = (slot: TimeSlot, preferred: number) => Math.abs(clockMinutes(shopTime(slot.start)) - preferred);
    const options = (list: readonly TimeSlot[], count: number = limit) => {
      const ranked = typeof requested === "number" ? list.toSorted((a, b) => distance(a, requested) - distance(b, requested)) : list;
      return ranked.slice(0, count).map(slotView);
    };
    const requestedTimeAvailable = args.time ? slots.some((slot) => shopTime(slot.start) === args.time) : undefined;
    const base = { date: args.date, ...(args.barberId && { requestedBarberId: args.barberId }), ...(requestedTimeAvailable !== undefined && { requestedTimeAvailable }), ...(serviceIds.includes(CONSULTATION_CUT_ID) ? {} : { totalDurationMinutes: totalDuration(services) }), slots: options(slots) };
    const requestedUnavailable = Boolean(args.barberId && (args.otherProfessionals || (args.time && !requestedTimeAvailable)));
    if (slots.length > 0 && !requestedUnavailable) return { ok: true, data: base };
    // Ese día sí hay horas, pero no en la franja pedida: se dicen aparte.
    if (all.length > 0 && !slots.length && !requestedUnavailable) return { ok: true, data: { ...base, noSlotsInFranja: true, otherSlots: options(all) } };
    // El límite es global, incluso si se ofrecen otras personas o fechas.
    const alt = await this.deps.availability.alternatives(slots.length ? { ...query, sameDayOnly: true } : query, context.now);
    const alternativesBarbers = alt.otherBarbers.length ? await this.deps.barbers.findByIds(alt.otherBarbers.map((b) => b.barberId)) : [];
    const owner = alternativesBarbers.find((b) => b.isOwner);
    let remaining: number = limit - (slots.length > 0 && !args.otherProfessionals ? 1 : 0);
    const otherBarbers = [];
    const ordered = typeof requested === "number" ? [...alt.otherBarbers].sort((a, b) =>
      Math.min(...a.slots.map((slot) => distance(slot, requested))) - Math.min(...b.slots.map((slot) => distance(slot, requested)))) : alt.otherBarbers;
    for (const barber of ordered) {
      if (remaining === 0) break;
      if (barber.barberId === owner?.id) continue;
      const available = args.franja ? barber.slots.filter((s) => (Number(shopTime(s.start).slice(0, 2)) >= AFTERNOON_FROM_HOUR) === (args.franja === "tarde")) : barber.slots;
      const offered = options(available, remaining);
      if (!offered.length) continue;
      otherBarbers.push({ barberId: barber.barberId, name: barber.name, slots: offered, requiresProfessionalConfirmation: true });
      remaining -= offered.length;
    }
    const alternatives = {
      otherBarbers,
      nextFree: !slots.length && remaining > 0 && alt.nextFree ? { date: alt.nextFree.date, slots: options(alt.nextFree.slots, remaining) } : null,
    };
    return { ok: true, data: { ...base, slots: options(slots, limit - otherBarbers.reduce((n, b) => n + b.slots.length, 0)), alternatives } };
  }

  /** Citas futuras del celular verificado que aún cuentan: pendientes, confirmadas o en riesgo. */
  private async activeAppointments(context: ToolContext): Promise<Appointment[]> {
    const customer = await this.deps.customers.findByPhone(normalizePhone(context.verifiedPhone));
    if (!customer) return [];
    const upcoming = await this.deps.appointments.findByCustomerFrom(customer.id, context.now);
    return upcoming.filter((a) => ACTIVE.includes(a.status)).toSorted((a, b) => a.slot.start.getTime() - b.slot.start.getTime());
  }

  private async views(appointments: readonly Appointment[], knownBarbers?: readonly Barber[]) {
    const barbers = knownBarbers ?? await this.deps.barbers.findByIds([...new Set(appointments.map((a) => a.barberId))]);
    return appointments.map((a) => ({
      id: a.id,
      barberId: a.barberId,
      serviceIds: a.services.map((service) => service.serviceId),
      startTime: shopIso(a.slot.start),
      endTime: shopIso(a.slot.end),
      when: shopDateTime(a.slot.start),
      createdAt: a.createdAt?.toISOString() ?? null,
      status: a.status,
      ...(a.groupId && { groupId: a.groupId }),
      barberName: barbers.find((b) => b.id === a.barberId)?.name ?? "",
      services: a.isServicePendingDefinition ? ["Corte a elegir con el barbero"] : a.services.map((s) => s.name),
      pendingService: a.isServicePendingDefinition,
      durationMinutes: a.slot.durationMinutes,
      price: a.isServicePendingDefinition || a.services.some((service) => service.serviceId === CONSULTATION_CUT_ID) ? "A definir según el corte" : formatPrice(a.totalCents),
      ...(a.notes && { notes: a.notes }),
    }));
  }
}

const slotView = (slot: TimeSlot) => ({ startTime: shopIso(slot.start), time: shopTime(slot.start) });
const clockMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const formatPrice = (cents: number) => `S/ ${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
const dayText = new Intl.DateTimeFormat("es-PE", { weekday: "long", day: "numeric", month: "short", timeZone: "America/Lima" });
function bookingWhen(start: Date, now: Date): string {
  const localDate = shopDateOf(start);
  const today = shopDateOf(now);
  const relative = localDate === today ? "hoy " : localDate === addDays(today, 1) ? "mañana " : "";
  return `${relative}${dayText.format(start)} a las ${whatsappHours(shopTime(start))}`;
}

/** Avisos tras la operación: un aviso fallido no la deshace; se cuentan para registrarlos. */
async function notices(tasks: (() => Promise<{ failed: number }>)[]): Promise<number> {
  const results = await Promise.allSettled(tasks.map((task) => task()));
  return results.reduce((sum, r) => sum + (r.status === "rejected" ? 1 : r.value.failed), 0);
}
