import { z } from "zod";
import { getPanelSession } from "@/app/panel/session";
import { isPanelOrigin } from "@/app/panel/origin";
import { getUseCases } from "@/infrastructure/container";
import { canOperateStation } from "@/core/entities/station";
import { OutsideBusinessHoursError } from "@/core/errors/domain-errors";

const staffId = z.uuid();
const commandSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("walk-in"), staffId, serviceId: z.uuid().nullish(), customerName: z.string().trim().max(60).optional() }),
  z.strictObject({ action: z.literal("seat"), staffId, appointmentId: z.uuid() }),
  z.strictObject({ action: z.literal("finish"), staffId, appointmentId: z.uuid(), serviceId: z.uuid().optional() }),
  z.strictObject({ action: z.literal("define-service"), staffId, appointmentId: z.uuid(), serviceId: z.uuid() }),
  z.strictObject({ action: z.literal("extend"), staffId, appointmentId: z.uuid() }),
  z.strictObject({ action: z.literal("assign-service"), staffId, appointmentId: z.uuid(), serviceId: z.uuid() }),
  z.strictObject({ action: z.literal("void"), staffId, appointmentId: z.uuid(), reason: z.string().trim().max(500).optional() }),
  z.strictObject({ action: z.literal("report-error"), staffId, appointmentId: z.uuid(), reason: z.string().trim().max(500).optional() }),
  z.strictObject({ action: z.literal("seat-queue"), staffId, waitingId: z.uuid().optional() }),
]);

export async function POST(request: Request): Promise<Response> {
  const session = await getPanelSession();
  if (!session) return Response.json({ error: "Inicia sesión para continuar." }, { status: 401 });
  if (!isPanelOrigin(request.headers)) return Response.json({ error: "Origen no autorizado." }, { status: 403 });
  const parsed = commandSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Revisa los datos de la atención." }, { status: 400 });
  const command = parsed.data;
  if (!canOperateStation(session, command.staffId)) {
    return Response.json({ error: "Solo puedes operar tu silla." }, { status: 403 });
  }
  try {
    const result = await getUseCases().operateStation.execute(session, command);
    switch (result) {
      case "ok": return Response.json({ ok: true });
      case "forbidden": return Response.json({ error: "Acceso denegado." }, { status: 403 });
      case "not-found": return Response.json({ error: "La atención o el servicio ya no está disponible." }, { status: 404 });
      case "conflict": return Response.json({ error: "La silla o el turno cambió. Revisa la agenda y vuelve a intentar." }, { status: 409 });
      case "no-time": return Response.json({ error: "Sin tiempo suficiente antes del cierre efectivo." }, { status: 409 });
    }
  } catch (error) {
    if (error instanceof OutsideBusinessHoursError) {
      return Response.json({ code: error.code, error: error.message, nextOpeningLabel: error.nextOpeningLabel }, { status: 400 });
    }
    throw error;
  }
}
