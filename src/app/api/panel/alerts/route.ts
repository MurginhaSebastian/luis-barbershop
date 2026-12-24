import { z } from "zod";
import { getPanelSession } from "@/app/panel/session";
import { isPanelOrigin } from "@/app/panel/origin";
import { getDb } from "@/infrastructure/db/client";
import { DrizzleOwnerAlertRepository } from "@/infrastructure/db/repositories/owner-alert-repository";
import { OWNER_ALERT_KINDS } from "@/application/ports/repositories/owner-alert-repository";

const commandSchema = z.strictObject({ kind: z.enum(OWNER_ALERT_KINDS), subjectId: z.uuid(), eventAt: z.iso.datetime() });

export async function POST(request: Request) {
  const session = await getPanelSession();
  if (!session) return Response.json({ error: "Inicia sesión para continuar." }, { status: 401 });
  if (session.role !== "OWNER" || !isPanelOrigin(request.headers)) return Response.json({ error: "Acceso denegado." }, { status: 403 });
  const parsed = commandSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Revisa la alerta." }, { status: 400 });
  const { kind, subjectId, eventAt } = parsed.data;
  const reviewed = await new DrizzleOwnerAlertRepository(getDb()).review(session, kind, subjectId, new Date(eventAt));
  return reviewed ? Response.json({ ok: true }) : Response.json({ error: "La alerta ya cambió. Actualiza el panel." }, { status: 409 });
}
