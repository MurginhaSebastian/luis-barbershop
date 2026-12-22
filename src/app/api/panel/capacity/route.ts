import { z } from "zod";
import { getPanelSession } from "@/app/panel/session";
import { isPanelOrigin } from "@/app/panel/origin";
import { DomainError } from "@/core/errors/domain-errors";
import { capacityWindowSchema } from "@/application/use-cases/agenda/capacity-input";
import { getDb } from "@/infrastructure/db/client";
import { DrizzleCapacityRepository } from "@/infrastructure/db/repositories/capacity-repository";

const command = z.discriminatedUnion("action", [
  capacityWindowSchema.extend({ action: z.literal("pause") }),
  z.object({ action: z.literal("resume"), staffId: z.uuid().nullable() }),
]);

export async function POST(request: Request) {
  const session = await getPanelSession();
  if (!session) return Response.json({ error: "Inicia sesión." }, { status: 401 });
  if (session.role !== "OWNER" || !isPanelOrigin(request.headers)) return Response.json({ error: "Acceso denegado." }, { status: 403 });
  const parsed = command.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Revisa los datos del cupo." }, { status: 400 });
  const capacity = new DrizzleCapacityRepository(getDb());
  const now = new Date();
  try {
    if (parsed.data.action === "pause") await capacity.pause(parsed.data, now);
    else await capacity.resume(parsed.data.staffId, now);
    return Response.json({ ok: true });
  } catch (error) {
    if (error instanceof DomainError) return Response.json({ error: error.message }, { status: 400 });
    throw error;
  }
}

