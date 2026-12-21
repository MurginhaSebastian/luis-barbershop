"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getUseCases } from "@/infrastructure/container";
import type { AdminState } from "@/presentation/components/panel/admin-state";
import { parseHoursForm } from "../admin-schema";
import { firstIssue, runAdmin } from "../run-admin";
import { requirePanelSession } from "../session";

export async function saveOwnHoursAction(barberId: string, mode: "activate" | "inherit" | "save", form: FormData): Promise<AdminState> {
  await requirePanelSession({ mutation: true });
  if (!z.uuid().safeParse(barberId).success || !["activate", "inherit", "save"].includes(mode)) {
    return { error: "Selecciona un profesional válido." };
  }
  return runAdmin(async () => {
    const { manageSchedule } = getUseCases();
    let week = null;
    if (mode === "activate") {
      week = await manageSchedule.getOwnWeeklyHours(barberId) ?? await manageSchedule.getWeeklyHours();
    }
    if (mode === "save") {
      week = [];
      for (let weekday = 0; weekday < 7; weekday++) {
        const day = new FormData();
        day.set("weekday", String(weekday));
        for (const key of ["open1", "close1", "open2", "close2"]) day.set(key, form.get(`${weekday}-${key}`) ?? "");
        const parsed = parseHoursForm(day);
        if (!parsed.success) return firstIssue(parsed.error);
        week.push(parsed.data.hours);
      }
    }
    await manageSchedule.saveOwnWeeklyHours(barberId, week);
    for (const path of ["/panel", "/panel/mi-silla", "/panel/reservar", "/panel/horario"]) revalidatePath(path);
    return { ok: "Guardado." };
  });
}
