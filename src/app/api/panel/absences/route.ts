import { z } from "zod";
import { getPanelSession } from "@/app/panel/session";
import { isPanelOrigin } from "@/app/panel/origin";
import { getDb } from "@/infrastructure/db/client";
import { DrizzleAbsenceRepository } from "@/infrastructure/db/repositories/absence-repository";
import { InvalidCatalogError, NotFoundError } from "@/core/errors/domain-errors";

const input = z.object({
  barberId: z.uuid().nullable(), from: z.iso.date(), to: z.iso.date(),
  fromTime: z.string().optional(), toTime: z.string().optional(),
  reason: z.string().trim().max(120), quick: z.boolean().optional(),
});
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("inspect"), input }),
  z.object({ action: z.literal("confirm"), input, acknowledgedIds: z.array(z.uuid()).max(1000) }),
  z.object({ action: z.literal("reactivate"), staffId: z.uuid() }),
  z.object({ action: z.literal("reassign"), input, id: z.uuid(), kind: z.enum(["waiting", "appointment"]), target: z.uuid() }),
]);

export async function POST(request: Request) {
  const session = await getPanelSession();
  if (!session) return Response.json({ error: "Inicia sesión." }, { status: 401 });
  if (session.role !== "OWNER" || !isPanelOrigin(request.headers)) return Response.json({ error: "Acceso denegado." }, { status: 403 });
  const parsed = command.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Revisa los datos del bloqueo." }, { status: 400 });
  const repo = new DrizzleAbsenceRepository(getDb());
  const now = new Date();
  const data = parsed.data;
  try {
    switch (data.action) {
      case "inspect": return Response.json({ conflicts: await repo.inspect(data.input, now) });
      case "confirm": return Response.json({ conflicts: await repo.confirm(data.input, now, data.acknowledgedIds) });
      case "reactivate":
        await repo.reactivateToday(data.staffId, now);
        return Response.json({ ok: true });
      case "reassign":
        await repo.reassign(data.input, data.id, data.kind, data.target, now);
        return Response.json({ conflicts: await repo.inspect(data.input, now) });
    }
  } catch (error) {
    if (error instanceof InvalidCatalogError || error instanceof NotFoundError) return Response.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
