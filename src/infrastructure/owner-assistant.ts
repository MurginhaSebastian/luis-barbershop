import { randomUUID } from "node:crypto";
import { DrizzleOwnerServiceRepository } from "./db/repositories/owner-service-repository";
import { formatPrice } from "@/presentation/lib/format";
import { capacitySlot } from "@/core/scheduling/capacity";
import { DrizzleCapacityRepository } from "./db/repositories/capacity-repository";
import type { OwnerAction } from "@/application/use-cases/assistant/owner-action";
import { OwnerAssistant } from "@/application/use-cases/assistant/owner-assistant";
import { SlotUnavailableError } from "@/core/errors/domain-errors";
import { bookingWindow, shopDateOf, shopDayRange } from "@/core/scheduling/availability";
import { shopTime } from "@/application/shop-time";
import { TimeSlot } from "@/core/entities/time-slot";
import type { Appointment } from "@/core/entities/appointment";
import type { StaffSession } from "@/core/entities/staff-access";
import type { WhatsAppConfig } from "./whatsapp/whatsapp-cloud";
import { WhatsAppCloudSender } from "./whatsapp/whatsapp-cloud";
import { downloadAudio, readSpeechToText } from "./whatsapp/speech-to-text";
import { AnthropicAssistant, DEFAULT_ANTHROPIC_MODEL } from "./assistant/anthropic-assistant";
import { getDb } from "./db/client";
import { DrizzleQueueRepository } from "./db/repositories/queue-repository";
import { DrizzleAbsenceRepository } from "./db/repositories/absence-repository";
import { DrizzleStaffRepository } from "./db/repositories/staff-repository";
import { DrizzleServiceRepository } from "./db/repositories/catalog-repositories";
import { DrizzleOwnerPendingStore } from "./db/repositories/owner-pending-repository";
import { DrizzleProcessedMessageRepository } from "./db/repositories/processed-message-repository";
import { DrizzleAppointmentRepository } from "./db/repositories/appointment-repository";
import { DrizzleOwnerAppointmentRepository, OWNER_CHANGEABLE_STATUSES } from "./db/repositories/owner-appointment-repository";
import { ownerAppointmentSnapshot, ownerAppointmentTargets, type OwnerAppointmentChange } from "@/application/use-cases/assistant/owner-appointment";
import { DrizzleCustomerRepository } from "./db/repositories/customer-repository";
import type { getUseCases } from "./container";

const localTime = (date: Date) => date.toLocaleString("es-PE", { timeZone: "America/Lima", dateStyle: "short", timeStyle: "short" });
const bookInput = (action: Extract<OwnerAction, { kind: "booking" }>) => ({
  area: action.area, mode: action.mode, people: action.people,
  customer: { name: action.customerName, phone: action.customerPhone || null },
  barberId: action.barberId, start: new Date(action.start), source: "PANEL" as const,
});
const normalize = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
const chronological = (a: Appointment, b: Appointment) => a.slot.start.getTime() - b.slot.start.getTime() || a.id.localeCompare(b.id);

type AppointmentAction = Extract<OwnerAction, { kind: "appointment" }>;

function appointmentChange(action: AppointmentAction, groupId?: string): OwnerAppointmentChange {
  if (action.operation === "reschedule" && !action.start) throw new Error("Indica la nueva fecha y hora.");
  return { start: action.operation === "cancel" ? null : action.start!, barberId: action.newBarberId, reason: action.reason, groupId };
}

function appointmentOptions(action: AppointmentAction, all: Appointment[]) {
  const matches = all.filter((appointment) =>
    (!action.appointmentId || appointment.id === action.appointmentId) && (!action.groupId || appointment.groupId === action.groupId) &&
    (!action.customerName || normalize(appointment.customerName).includes(normalize(action.customerName))) &&
    (!action.barberId || appointment.barberId === action.barberId) && (!action.date || shopDateOf(appointment.slot.start) === action.date) &&
    (!action.time || shopTime(appointment.slot.start) === action.time));
  if (action.wholeGroup || action.memberNumber !== undefined) {
    const grouped = [...new Set(matches.flatMap((appointment) => appointment.groupId ? [appointment.groupId] : []))].map((id) => all.filter((appointment) => appointment.groupId === id).sort(chronological));
    return action.wholeGroup ? grouped : grouped.flatMap((group) => group[action.memberNumber! - 1] ? [[group[action.memberNumber! - 1]]] : []);
  }
  return matches.map((appointment) => [appointment]);
}

export function getOwnerAssistant(config: WhatsAppConfig & { ownerPhone: string }, cases: ReturnType<typeof getUseCases>) {
  const db = getDb();
  const staff = new DrizzleStaffRepository(db);
  const queue = new DrizzleQueueRepository(db);
  const absence = new DrizzleAbsenceRepository(db);
  const capacity = new DrizzleCapacityRepository(db);
  const services = new DrizzleServiceRepository(db);
  const appointments = new DrizzleAppointmentRepository(db);
  const serviceChanges = new DrizzleOwnerServiceRepository(db);
  const changes = new DrizzleOwnerAppointmentRepository(db);
  const customers = new DrizzleCustomerRepository(db);
  const processed = new DrizzleProcessedMessageRepository(db);
  const sender = new WhatsAppCloudSender(config, fetch, (id) => processed.claim("out:" + id));
  const ownerActor = async (): Promise<StaffSession> => {
    const owner = await staff.findOwner();
    if (!owner?.isActive) throw new Error("El perfil del propietario no está activo.");
    return { staffId: owner.staffId, role: "OWNER", tokenVersion: owner.tokenVersion };
  };
  const booking = (action: Extract<OwnerAction, { kind: "booking" }>) => {
    if (action.customerPhone === config.ownerPhone) throw new Error("El número privado no puede ser el teléfono del cliente.");
    return bookInput(action);
  };
  const upcoming = async (now: Date) => (await appointments.findInRange(TimeSlot.create(shopDayRange(shopDateOf(now)).start, bookingWindow(now).notAfter)))
    .filter((appointment) => OWNER_CHANGEABLE_STATUSES.some((status) => status === appointment.status)).sort(chronological);
  return new OwnerAssistant({
    phone: config.ownerPhone,
    model: process.env.ANTHROPIC_API_KEY ? new AnthropicAssistant(process.env.ANTHROPIC_API_KEY, process.env.ANTHROPIC_MODEL || DEFAULT_ANTHROPIC_MODEL) : null,
    stt: readSpeechToText(process.env),
    download: (id) => downloadAudio(config, id),
    send: (phone, text) => sender.sendText(phone, text),
    pending: new DrizzleOwnerPendingStore(db),
    now: () => new Date(),
    context: async (now) => {
      const actor = await ownerActor();
      const [stations, catalog, agenda, waiting, future] = await Promise.all([
        staff.listActiveStations(), services.findAll(), cases.getAgenda.execute({ date: shopDateOf(now) }), queue.list(), upcoming(now),
      ]);
      const statuses = await Promise.all(stations.map(async (profile) => {
        const day = await cases.getStationDay.execute(actor, profile, now);
        return { name: profile.name, id: profile.staffId, area: profile.area, open: day?.isWithinBusinessHours, live: Boolean(day?.live), cupoLleno: Boolean(await capacity.active(profile.staffId, now)), next: day?.next?.start };
      }));
      return JSON.stringify({
        now: localTime(now), date: shopDateOf(now), team: statuses,
        services: catalog.map(({ id, name, area, durationMinutes, priceCents, active }) => ({ id, name, area, durationMinutes, priceCents, active })),
        agenda: agenda.items.map(({ customerName, barberName, start, status, services }) => ({ customerName, barberName, start, status, services })),
        editableAppointments: future.map((appointment) => ({ id: appointment.id, groupId: appointment.groupId, customerName: appointment.customerName, barberId: appointment.barberId, start: appointment.slot.start.toISOString() })),
        waiting: waiting.map(({ name, staffId, area, durationMinutes }) => ({ name, staffId, area, durationMinutes })),
      });
    },
    prepare: async (action, now) => {
      const [actor, stations, catalog] = await Promise.all([ownerActor(), staff.listActiveStations(), services.findAllActive()]);
      if (action.kind === "booking") {
        const input = booking(action);
        const preview = await cases.bookGroup.preview(input).catch(async (error: unknown) => {
          if (!(error instanceof SlotUnavailableError)) throw error;
          const serviceIds = action.people.flatMap((person) => person.serviceId ? [person.serviceId] : []);
          if (action.people.length === 1 && serviceIds.length) {
            const alternatives = await cases.getAvailableSlots.alternatives({
              barberId: action.barberId ?? null, serviceIds, date: shopDateOf(input.start),
            });
            const slots = alternatives.otherBarbers.flatMap((barber) => barber.slots.slice(0, 2).map((slot) => `${barber.name} · ${localTime(slot.start)}`));
            if (alternatives.nextFree) slots.push(...alternatives.nextFree.slots.slice(0, 2).map((slot) => localTime(slot.start)));
            if (slots.length) throw new Error(error.message + " Alternativas: " + slots.join(", ") + ". Indica la opción que prefieras.");
          }
          const suggestions = stations.filter((station) => station.area === action.area.toUpperCase() && station.staffId !== action.barberId).map((station) => station.name);
          throw new Error(error.message + (suggestions.length ? " Podemos consultar otra hora o a " + suggestions.join(", ") + "." : " Indica otra fecha u hora."));
        });
        const summary = preview.map((p) => `${p.customerName} · ${p.serviceName} (${p.durationMinutes} min) · ${localTime(p.start)} con ${p.barberName}`).join("\n");
        return { action, expectedBarberIds: preview.map((p) => p.barberId), expectedDurations: preview.map((p) => p.durationMinutes), summary: "Entendí:\n" + summary + (action.customerPhone ? `\nTeléfono: ${action.customerPhone}` : "\nSin teléfono registrado.") };
      }
      if (action.kind === "queue") {
        const result = await queue.preview(actor, action, now);
        if (result !== "ok") throw new Error("La silla o el local no están disponibles. Elige otra silla de la misma área.");
        const target = stations.find((s) => s.staffId === action.staffId)?.name ?? `Cola general ${action.area}`;
        const service = catalog.find((s) => s.id === action.serviceId)?.name ?? "Por definir";
        return { action, summary: `Entendí: ${action.quantity} en espera · ${target} · ${service}${action.name ? " · " + action.name : ""}.` };
      }
      if (action.kind === "capacity") {
        const target = action.staffId ? stations.find((station) => station.staffId === action.staffId)?.name : "Todo el local";
        if (!target) throw new Error("El profesional no está activo.");
        if (action.operation === "resume") return { action, summary: `Entendí: reanudar nuevos cortes · ${target}.` };
        const slot = capacitySlot(action, now);
        return { action, expectedCapacityDate: shopDateOf(now), summary: `Entendí: pausar nuevos cortes · ${target} · ${localTime(slot.start)} a ${localTime(slot.end)}. Las citas y esperas existentes se mantienen.` };
      }
      if (action.kind === "service") {
        const catalog = await services.findAll();
        const matches = catalog.filter((service) => (action.serviceId ? service.id === action.serviceId : normalize(service.name) === normalize(action.name)) && (!action.area || service.area === action.area));
        if (action.operation === "update" && matches.length !== 1) throw new Error("Indica el servicio exacto y su área.");
        if (action.operation === "create" && (!action.area || action.priceCents === undefined || action.durationMinutes === undefined)) throw new Error("Indica área, precio y duración.");
        const before = action.operation === "update" ? matches[0] : null;
        const after = { id: before?.id ?? randomUUID(), name: before?.name ?? action.name, area: before?.area ?? action.area!, priceCents: action.priceCents ?? before!.priceCents, durationMinutes: action.durationMinutes ?? before!.durationMinutes, active: action.active ?? before?.active ?? true };
        const serviceChange = { before, after };
        if (!await serviceChanges.change(actor, serviceChange, now, true)) throw new Error("El servicio cambió. Solicita otra propuesta.");
        const describe = (service: typeof after) => `${service.name} · ${service.area} · ${formatPrice(service.priceCents)} · ${service.durationMinutes} min · ${service.active ? "Visible" : "Oculto"}`;
        const warning = before && !after.active ? "\nLas citas existentes se mantienen; revisa las citas futuras." : "";
        return { action, serviceChange, summary: `Antes → después:\n${before ? describe({ ...before, area: before.area ?? "barberia" }) : "Servicio nuevo"}\n→ ${describe(after)}${warning}` };
      }
      if (action.kind === "appointment") {
        appointmentChange(action);
        const options = appointmentOptions(action, await upcoming(now));
        if (!options.length) throw new Error("No encontré citas vigentes con esos datos. Indica nombre, fecha, hora o profesional.");
        if (options.length > 10) throw new Error("Hay muchas citas. Indica también fecha, hora o profesional.");
        const line = (appointment: Appointment) => `${appointment.customerName} · ${localTime(appointment.slot.start)} con ${stations.find((station) => station.staffId === appointment.barberId)?.name ?? "Profesional"}`;
        if (options.length > 1) return { action, summary: "Encontré varias citas:\n" + options.map((option, i) => `${i + 1}. ${line(option[0])}${option.length > 1 ? ` · ${option.length} integrantes` : ""}`).join("\n"),
          choices: options.map((option) => ({ kind: "appointment", operation: action.operation, start: action.start, newBarberId: action.newBarberId, reason: action.reason,
            appointmentId: option[0].id, wholeGroup: action.wholeGroup })) };
        const [members] = options;
        const groupId = action.wholeGroup ? members[0].groupId ?? undefined : undefined;
        const snapshots = members.map(ownerAppointmentSnapshot);
        const change = appointmentChange(action, groupId);
        if (!await changes.change(actor, snapshots, change, now, true)) throw new Error("El horario no está disponible o la cita ya cambió. Revisa la agenda.");
        const targets = ownerAppointmentTargets(snapshots, change);
        const details = members.map((appointment) => {
          const target = targets.find((item) => item.member.id === appointment.id);
          const after = target ? `${localTime(target.target.start)} con ${stations.find((station) => station.staffId === target.barberId)?.name ?? "Profesional"}` : "Cancelada";
          return `${line(appointment)} → ${after}`;
        });
        const hasPhone = (await customers.findByIds(members.map((appointment) => appointment.customerId))).some((customer) => Boolean(customer.phone));
        return { action: { ...action, groupId }, appointmentSnapshots: snapshots, summary: "Antes → después:\n" + details.join("\n") + (hasPhone ? "\nEl cambio no envía aviso automático por WhatsApp; avisa al cliente." : "\nSin teléfono registrado.") };
      }
      const affected = await absence.inspect(action, now);
      const name = stations.find((s) => s.staffId === action.barberId)?.name;
      if (!name) throw new Error("El profesional no está activo.");
      const conflicts = affected.length ? "\nRequiere aviso manual: " + affected.map((item) => item.name + (item.alternatives.length ? " (alternativas: " + item.alternatives.map((a) => a.name).join(", ") + ")" : "")).join("; ") : "";
      return { action, summary: `Entendí: ${name} · ${action.reason} · ${action.quick ? "hoy" : action.from + " a " + action.to}${conflicts}`, acknowledgedIds: affected.map((item) => item.id) };
    },
    execute: async ({ action, acknowledgedIds, expectedBarberIds, expectedDurations, expectedCapacityDate, appointmentSnapshots, choices, serviceChange }, now) => {
      const actor = await ownerActor();
      if (choices) throw new Error("Elige primero una opción.");
      if (action.kind === "booking") {
        await cases.bookGroup.execute({ ...booking(action), expectedBarberIds, expectedDurations });
        return "Reserva registrada.";
      }
      if (action.kind === "queue") {
        if (await queue.add(actor, action, now) !== "ok") throw new Error("La cola ya no está disponible.");
        return "Entrada de espera registrada.";
      }
      if (action.kind === "capacity") {
        if (action.operation === "resume") {
          await capacity.resume(action.staffId, now);
          return "Nuevos cortes reanudados.";
        }
        if (expectedCapacityDate !== shopDateOf(now)) throw new Error("La propuesta correspondía a otro día. Solicita una nueva pausa.");
        await capacity.pause(action, now);
        return "Cupo lleno: nuevos cortes pausados.";
      }
      if (action.kind === "service") {
        if (!serviceChange || !await serviceChanges.change(actor, serviceChange, now)) throw new Error("El servicio cambió. Solicita otra propuesta.");
        return "Cambio de servicio registrado.";
      }
      if (action.kind === "appointment") {
        if (!appointmentSnapshots?.length || !await changes.change(actor, appointmentSnapshots, appointmentChange(action, action.wholeGroup ? action.groupId : undefined), now)) throw new Error("El horario ya no está disponible o las citas cambiaron. Solicita una nueva propuesta.");
        return action.operation === "cancel" ? "Cancelación registrada." : "Reprogramación registrada.";
      }
      const conflicts = await absence.confirm(action, now, acknowledgedIds ?? []);
      if (conflicts.length) throw new Error("Hay nuevos conflictos. Solicita otra propuesta para revisarlos.");
      return "Ausencia registrada.";
    },
  });
}
