"use server";

import { getDb } from "@/infrastructure/db/client";
import { DrizzleAppointmentRepository } from "@/infrastructure/db/repositories/appointment-repository";
import { DrizzleOwnerAppointmentRepository, OWNER_CHANGEABLE_STATUSES } from "@/infrastructure/db/repositories/owner-appointment-repository";
import { ownerAppointmentSnapshot } from "@/application/use-cases/assistant/owner-appointment";
import { TimeSlot } from "@/core/entities/time-slot";
import { shopDateOf, shopDayRange, bookingWindow } from "@/core/scheduling/availability";
import { createHash } from "node:crypto";
import { refresh } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { AppointmentStatus } from "@/core/entities/appointment";
import { DomainError } from "@/core/errors/domain-errors";
import { LoginThrottle } from "@/infrastructure/auth/login-throttle";
import { verifyPassword } from "@/infrastructure/auth/password";
import { getPanelConfig } from "@/infrastructure/auth/session";
import { getUseCases } from "@/infrastructure/container";
import type { LoginState } from "@/presentation/components/panel/login-form";
import { endPanelSession, requirePanelSession, requireOwner, startPanelSession } from "./session";
import { isPanelOrigin } from "./origin";

const MAX_PASSWORD_LENGTH = 200;
const throttle = new LoginThrottle();

export async function loginAction(_prev: LoginState, form: FormData): Promise<LoginState> {
  const config = getPanelConfig();
  if (!config) return { error: "El panel aún no está configurado." };

  // Railway pone la IP real en x-forwarded-for: probado el 2026-11-29, ignora una falsa enviada por el cliente.
  // x-real-ip (también de Railway) es el respaldo: sin ninguna, todos compartirían el mismo contador.
  const h = await headers();
  if (!isPanelOrigin(h)) return { error: "Origen del panel no autorizado." };
  const origin = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip")?.trim() || "local";
  const now = new Date();
  if (throttle.isBlocked(origin, now)) return { error: "Demasiados intentos. Espera 15 minutos." };

  const password = form.get("password");
  const valid =
    typeof password === "string" &&
    password.length <= MAX_PASSWORD_LENGTH &&
    (await verifyPassword(password, config.passwordHash));
  if (!valid) {
    throttle.recordFailure(origin, now);
    // Rastro de intentos sin guardar la IP: un resumen corto basta para ver si se repite el mismo origen.
    const ref = origin === "local" ? "local" : `ip#${createHash("sha256").update(origin).digest("hex").slice(0, 8)}`;
    console.warn("panel: clave incorrecta", { origen: ref });
    return { error: "La clave no es correcta." };
  }

  throttle.reset(origin);
  if (!await startPanelSession(config.sessionSecret)) return { error: "El perfil de Luis no está disponible." };
  redirect("/panel");
}

// Poner en riesgo y vencer es cosa del sistema (ciclo de confirmaciones), no un botón del panel.
const statusChange = z.strictObject({ id: z.uuid(), status: z.enum(AppointmentStatus).exclude(["EXPIRED", "AT_RISK", "IN_PROGRESS"]) });

export async function changeStatusAction(id: string, status: AppointmentStatus): Promise<{ error?: string }> {
  await requirePanelSession({ mutation: true });
  const parsed = statusChange.safeParse({ id, status });
  if (!parsed.success) return { error: "No se pudo identificar la cita." };

  try {
    await getUseCases().changeAppointmentStatus.execute(parsed.data);
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message };
    console.error("changeStatusAction", error);
    return { error: "No se pudo guardar el cambio. Inténtalo de nuevo." };
  }
  refresh();
  return {};
}

const pauseChange = z.object({ phone: z.string().regex(/^\d{8,15}$/), paused: z.boolean() }).strict();

/** "Atender yo" (3 h) o "Reactivar asistente" desde el panel de chats. */
export async function setAssistantPauseAction(phone: string, paused: boolean): Promise<{ error?: string }> {
  await requirePanelSession({ mutation: true });
  const parsed = pauseChange.safeParse({ phone, paused });
  if (!parsed.success) return { error: "No se pudo identificar el chat." };

  try {
    const { assistantPause } = getUseCases();
    await (parsed.data.paused ? assistantPause.luisAttends(parsed.data.phone) : assistantPause.resume(parsed.data.phone));
  } catch (error) {
    console.error("setAssistantPauseAction", error);
    return { error: "No se pudo guardar el cambio. Inténtalo de nuevo." };
  }
  refresh();
  return {};
}

export async function logoutAction(): Promise<void> {
  if (!isPanelOrigin(await headers())) throw new Error("Origen del panel no autorizado.");
  await endPanelSession();
  redirect("/panel/entrar");
}

export async function changeAgendaAppointmentAction(input: unknown): Promise<{ error?: string }> {
  await requirePanelSession({ mutation: true });
  const actor = await requireOwner();
  const parsed = z.object({ id: z.uuid(), wholeGroup: z.boolean(), start: z.iso.datetime({ offset: true }).nullable(), barberId: z.uuid().optional() }).safeParse(input);
  if (!parsed.success) return { error: "Revisa los datos de la cita." };
  const { id, wholeGroup, start, barberId } = parsed.data;
  const now = new Date();
  const repo = new DrizzleAppointmentRepository(getDb());
  const item = await repo.findById(id);
  if (!item || (wholeGroup && !item.groupId)) return { error: "No encontré la cita." };
  const members = wholeGroup ? (await repo.findInRange(TimeSlot.create(shopDayRange(shopDateOf(now)).start, bookingWindow(now).notAfter))).filter((a) => a.groupId === item.groupId && OWNER_CHANGEABLE_STATUSES.some((status) => status === a.status)) : [item];
  const changed = await new DrizzleOwnerAppointmentRepository(getDb()).change(actor, members.map(ownerAppointmentSnapshot), { start, barberId, groupId: wholeGroup ? item.groupId! : undefined }, now);
  if (!changed) return { error: "La cita cambió o el horario no está disponible." };
  refresh();
  return {};
}