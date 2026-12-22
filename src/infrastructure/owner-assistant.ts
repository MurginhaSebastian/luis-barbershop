import { capacitySlot } from "@/core/scheduling/capacity";
import { DrizzleCapacityRepository } from "./db/repositories/capacity-repository";
import type { OwnerAction } from "@/application/use-cases/assistant/owner-action";
import { OwnerAssistant } from "@/application/use-cases/assistant/owner-assistant";
import { SlotUnavailableError } from "@/core/errors/domain-errors";
import { shopDateOf } from "@/core/scheduling/availability";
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
import type { getUseCases } from "./container";

const localTime = (date: Date) => date.toLocaleString("es-PE", { timeZone: "America/Lima", dateStyle: "short", timeStyle: "short" });
const bookInput = (action: Extract<OwnerAction, { kind: "booking" }>) => ({
  area: action.area, mode: action.mode, people: action.people,
  customer: { name: action.customerName, phone: action.customerPhone || null },
  barberId: action.barberId, start: new Date(action.start), source: "PANEL" as const,
});

export function getOwnerAssistant(config: WhatsAppConfig & { ownerPhone: string }, cases: ReturnType<typeof getUseCases>) {
  const db = getDb();
  const staff = new DrizzleStaffRepository(db);
  const queue = new DrizzleQueueRepository(db);
  const absence = new DrizzleAbsenceRepository(db);
  const capacity = new DrizzleCapacityRepository(db);
  const services = new DrizzleServiceRepository(db);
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
      const [stations, catalog, agenda, waiting] = await Promise.all([
        staff.listActiveStations(), services.findAllActive(), cases.getAgenda.execute({ date: shopDateOf(now) }), queue.list(),
      ]);
      const statuses = await Promise.all(stations.map(async (profile) => {
        const day = await cases.getStationDay.execute(actor, profile, now);
        return { name: profile.name, id: profile.staffId, area: profile.area, open: day?.isWithinBusinessHours, live: Boolean(day?.live), cupoLleno: Boolean(await capacity.active(profile.staffId, now)), next: day?.next?.start };
      }));
      return JSON.stringify({
        now: localTime(now), date: shopDateOf(now), team: statuses,
        services: catalog.map(({ id, name, area, durationMinutes }) => ({ id, name, area, durationMinutes })),
        agenda: agenda.items.map(({ customerName, barberName, start, status, services }) => ({ customerName, barberName, start, status, services })),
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
      const affected = await absence.inspect(action, now);
      const name = stations.find((s) => s.staffId === action.barberId)?.name;
      if (!name) throw new Error("El profesional no está activo.");
      const conflicts = affected.length ? "\nRequiere aviso manual: " + affected.map((item) => item.name + (item.alternatives.length ? " (alternativas: " + item.alternatives.map((a) => a.name).join(", ") + ")" : "")).join("; ") : "";
      return { action, summary: `Entendí: ${name} · ${action.reason} · ${action.quick ? "hoy" : action.from + " a " + action.to}${conflicts}`, acknowledgedIds: affected.map((item) => item.id) };
    },
    execute: async ({ action, acknowledgedIds, expectedBarberIds, expectedDurations, expectedCapacityDate }, now) => {
      const actor = await ownerActor();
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
      const conflicts = await absence.confirm(action, now, acknowledgedIds ?? []);
      if (conflicts.length) throw new Error("Hay nuevos conflictos. Solicita otra propuesta para revisarlos.");
      return "Ausencia registrada.";
    },
  });
}
