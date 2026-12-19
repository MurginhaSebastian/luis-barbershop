"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { DomainError, SlotUnavailableError } from "@/core/errors/domain-errors";
import { nextImmediateStart, shopDateOf } from "@/core/scheduling/availability";
import { getUseCases } from "@/infrastructure/container";
import { ANY_BARBER } from "@/presentation/lib/booking-flow";
import type { PanelBookingState, PanelSlotsResult } from "@/presentation/components/panel/panel-booking";
import { requirePanelSession } from "../session";

const slotsQuerySchema = z.strictObject({
  serviceIds: z.array(z.uuid()).min(1).max(5),
  barberId: z.uuid().nullable(),
  date: z.iso.date(),
});

export async function getPanelSlotsAction(input: {
  serviceIds: string[];
  barberId: string | null;
  date: string;
}): Promise<PanelSlotsResult> {
  await requirePanelSession({ forbiddenForStaff: true });
  const parsed = slotsQuerySchema.safeParse(input);
  if (!parsed.success) return { slots: [], closed: false, error: "Revisa el servicio y el día elegidos." };

  try {
    const { bookFromPanel } = getUseCases();
    const now = new Date();
    const available = await bookFromPanel.availableSlots(parsed.data);
    const immediateCandidate = parsed.data.date === shopDateOf(now) ? nextImmediateStart(now).toISOString() : undefined;
    const slots = available.slots.map((s) => s.start.toISOString());
    return {
      slots,
      immediateIso: immediateCandidate && slots.includes(immediateCandidate) ? immediateCandidate : undefined,
      closed: available.closed,
      alternatives: available.alternatives && {
        otherBarbers: available.alternatives.otherBarbers.map((b) => ({
          barberId: b.barberId,
          name: b.name,
          count: b.slots.length,
        })),
        nextDate: available.alternatives.nextFree?.date,
      },
    };
  } catch (error) {
    if (error instanceof DomainError) return { slots: [], closed: false, error: error.message };
    console.error("getPanelSlotsAction", error);
    return { slots: [], closed: false, error: "No se pudieron consultar las horas libres." };
  }
}

const createSchema = z.strictObject({
  barberId: z.union([z.uuid(), z.literal(ANY_BARBER)]).transform((v) => (v === ANY_BARBER ? null : v)),
  serviceIds: z.array(z.uuid()).min(1, "Elige al menos un servicio.").max(5),
  name: z.string().trim().min(2, "Escribe el nombre del cliente.").max(60, "El nombre es demasiado largo."),
  phone: z
    .string()
    .transform((s) => s.replace(/[\s-]/g, ""))
    .pipe(
      z.union([
        z.literal(""),
        z.string().regex(/^(\+?51)?9\d{8}$/, "Escribe un celular de 9 dígitos que empiece por 9, o déjalo vacío."),
      ]),
    ),
  start: z.iso.datetime({ error: "Elige una hora disponible." }).transform((s) => new Date(s)),
});

export async function createPanelAppointmentAction(_prev: PanelBookingState, form: FormData): Promise<PanelBookingState> {
  await requirePanelSession({ mutation: true, forbiddenForStaff: true });
  const parsed = createSchema.safeParse({
    barberId: form.get("barberId"),
    serviceIds: form.getAll("serviceIds"),
    name: form.get("name") ?? "",
    phone: form.get("phone") ?? "",
    start: form.get("start") ?? "",
  });
  if (!parsed.success) {
    const { fieldErrors } = z.flattenError(parsed.error);
    return {
      status: "error",
      message: "Revisa los datos marcados.",
      fieldErrors: Object.fromEntries(Object.entries(fieldErrors).map(([k, v]) => [k, v?.[0]])),
    };
  }

  try {
    const { bookFromPanel, bookingConfirmation } = getUseCases();
    const { appointment, barberName, displaced } = await bookFromPanel.execute({
      barberId: parsed.data.barberId,
      serviceIds: parsed.data.serviceIds,
      start: parsed.data.start,
      customer: { name: parsed.data.name, phone: parsed.data.phone || undefined },
    });
    if (displaced.length > 0) {
      after(async () => {
        try {
          await bookingConfirmation.notifyReleased(displaced);
        } catch (error) {
          console.error("aviso a clientes desplazados desde el panel", error);
        }
      });
    }
    refresh();
    return {
      status: "ok",
      start: appointment.slot.start.toISOString(),
      date: shopDateOf(appointment.slot.start),
      barberName,
      customerName: appointment.customerName,
      services: appointment.services.map((s) => s.name),
      totalCents: appointment.totalCents,
    };
  } catch (error) {
    if (error instanceof DomainError) {
      return { status: "error", message: error.message, slotTaken: error instanceof SlotUnavailableError };
    }
    console.error("createPanelAppointmentAction", error);
    return { status: "error", message: "No se pudo guardar la cita. Inténtalo de nuevo." };
  }
}
