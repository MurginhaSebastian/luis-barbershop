"use server";

import { z } from "zod";
import { MAX_IMAGE_BYTES } from "@/core/entities/image";
import { assertValidService } from "@/core/catalog/rules";
import { revalidatePath } from "next/cache";
import { TimeSlot } from "@/core/entities/time-slot";
import { getUseCases } from "@/infrastructure/container";
import type { AdminState } from "@/presentation/components/panel/admin-state";
import { parseBarberForm, parseBlockForm, parseHoursForm, parseProductForm, parseServiceForm } from "./admin-schema";
import { firstIssue, runAdmin as run } from "./run-admin";
import { requireOwner, requirePanelSession } from "./session";

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export async function saveServiceAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  await requirePanelSession({ mutation: true });
  const parsed = parseServiceForm(form);
  if (!parsed.success) return firstIssue(parsed.error);
  const goalValue = z.enum(["true", "false"]).optional().safeParse(form.has("countsForGoal") ? form.get("countsForGoal") : undefined);
  if (!goalValue.success) return firstIssue(goalValue.error);
  const goal = goalValue.data === undefined ? undefined : { countsForGoal: goalValue.data === "true", actor: await requireOwner() };
  return run(async () => {
    assertValidService(parsed.data);
    const { manageCatalog, manageSite } = getUseCases();
    const file = form.get("file");
    const remove = form.get("removePhoto") === "on";
    const hasPhoto = file instanceof File && file.size > 0;
    if (!hasPhoto && !remove) {
      if (goal) await manageCatalog.saveService(parsed.data, goal);
      else await manageCatalog.saveService(parsed.data);
      return { ok: "Guardado." };
    }
    if (hasPhoto && file.size > MAX_IMAGE_BYTES) return { error: "La foto pesa más de 5 MB." };
    const previous = parsed.data.id && (await manageCatalog.listServices()).find((s) => s.id === parsed.data.id)?.imageUrl;
    const imageUrl = hasPhoto ? await manageSite.store(new Uint8Array(await file.arrayBuffer())) : null;
    try {
      if (goal) await manageCatalog.saveService({ ...parsed.data, imageUrl }, goal);
      else await manageCatalog.saveService({ ...parsed.data, imageUrl });
    } catch (error) {
      await manageSite.discard(imageUrl);
      throw error;
    }
    await manageSite.discard(previous || null);
    return { ok: "Guardado." };
  });
}

export async function saveProductAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  await requirePanelSession({ mutation: true });
  const parsed = parseProductForm(form);
  if (!parsed.success) return firstIssue(parsed.error);
  return run(async () => {
    const { manageCatalog, manageSite } = getUseCases();
    const file = form.get("file");
    const remove = form.get("removePhoto") === "on";
    const hasPhoto = file instanceof File && file.size > 0;
    if (!hasPhoto && !remove) {
      await manageCatalog.saveProduct(parsed.data);
      return { ok: "Guardado." };
    }
    if (hasPhoto && file.size > MAX_IMAGE_BYTES) return { error: "La foto pesa más de 5 MB." };
    const previous = parsed.data.id && (await manageCatalog.listProducts()).find((p) => p.id === parsed.data.id)?.imageUrl;
    const imageUrl = hasPhoto ? await manageSite.store(new Uint8Array(await file.arrayBuffer())) : null;
    try {
      await manageCatalog.saveProduct({ ...parsed.data, imageUrl });
    } catch (error) {
      await manageSite.discard(imageUrl);
      throw error;
    }
    await manageSite.discard(previous || null);
    return { ok: "Guardado." };
  });
}

export async function deleteServiceAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  await requirePanelSession({ mutation: true });
  const parsed = z.uuid().safeParse(form.get("id"));
  if (!parsed.success) return { error: "No se pudo identificar el servicio." };
  return run(async () => {
    const result = await getUseCases().manageCatalog.deleteService(parsed.data);
    return { ok: result === "archived" ? "Servicio archivado." : "Servicio eliminado." };
  });
}

export async function deleteProductAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  await requirePanelSession({ mutation: true });
  const parsed = z.uuid().safeParse(form.get("id"));
  if (!parsed.success) return { error: "No se pudo identificar el producto." };
  return run(async () => {
    await getUseCases().manageCatalog.deleteProduct(parsed.data);
    return { ok: "Producto eliminado." };
  });
}

export async function saveBarberAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  await requirePanelSession({ mutation: true });
  const parsed = parseBarberForm(form);
  if (!parsed.success) return firstIssue(parsed.error);
  return run(async () => {
    const { upcoming } = await getUseCases().manageCatalog.saveBarber(parsed.data);
    if (upcoming === 0) return { ok: "Guardado." };
    const citas = plural(upcoming, "1 cita por venir", `${upcoming} citas por venir`);
    return { ok: "Guardado.", warning: `Tiene ${citas}: sigue en la agenda hasta que la gestiones.` };
  });
}

export async function saveDayHoursAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  await requirePanelSession({ mutation: true });
  const parsed = parseHoursForm(form);
  if (!parsed.success) return firstIssue(parsed.error);
  return run(async () => {
    await getUseCases().manageSchedule.saveDayHours(parsed.data.weekday, parsed.data.hours);
    for (const path of ["/", "/panel", "/panel/mi-silla", "/panel/reservar", "/panel/horario"]) revalidatePath(path);
    return { ok: "Guardado." };
  });
}

export async function addBlockAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  await requirePanelSession({ mutation: true });
  const parsed = parseBlockForm(form);
  if (!parsed.success) return firstIssue(parsed.error);
  return run(async () => {
    const { barberId, start, end, reason } = parsed.data;
    const slot = TimeSlot.create(start, end);
    const { conflicts } = await getUseCases().manageSchedule.addBlock({ barberId, slot, reason });
    if (conflicts === 0) return { ok: "Bloqueo añadido." };
    const citas = plural(conflicts, "1 cita ya reservada", `${conflicts} citas ya reservadas`);
    return { ok: "Bloqueo añadido.", warning: `Hay ${citas} en ese periodo: revísalas en la agenda, no se cancelan solas.` };
  });
}

export async function removeBlockAction(id: string): Promise<AdminState> {
  await requirePanelSession({ mutation: true });
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return { error: "No se pudo identificar el bloqueo." };
  return run(async () => {
    await getUseCases().manageSchedule.removeBlock(parsed.data);
    return { ok: "Bloqueo eliminado." };
  });
}
