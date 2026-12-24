import { z } from "zod";
import { getPanelSession } from "@/app/panel/session";
import { isPanelOrigin } from "@/app/panel/origin";
import { getDb } from "@/infrastructure/db/client";
import { DrizzleQueueRepository } from "@/infrastructure/db/repositories/queue-repository";

const input = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("add"), staffId: z.uuid().nullable(), area: z.enum(["BARBERIA", "SPA"]),
    quantity: z.number().int().min(1).max(5), name: z.string().max(60).optional(), serviceId: z.uuid().nullable() }),
  z.strictObject({ action: z.literal("remove"), id: z.uuid(), reason: z.string().trim().max(500).optional() }),
  z.strictObject({ action: z.literal("up"), id: z.uuid() }),
  z.strictObject({ action: z.literal("down"), id: z.uuid() }),
  z.strictObject({ action: z.literal("move"), id: z.uuid(), staffId: z.uuid().nullable() }),
  z.strictObject({ action: z.literal("define-service"), id: z.uuid(), serviceId: z.uuid().nullable() }),
]);

export async function POST(request: Request) {
  const session = await getPanelSession();
  if (!session) return Response.json({ error: "Inicia sesión." }, { status: 401 });
  if (!isPanelOrigin(request.headers)) return Response.json({ error: "Origen no autorizado." }, { status: 403 });
  const data = input.safeParse(await request.json().catch(() => null));
  if (!data.success) return Response.json({ error: "Revisa los datos de la cola." }, { status: 400 });
  const repository = new DrizzleQueueRepository(getDb());
  const command = data.data;
  const result = command.action === "add"
    ? await repository.add(session, command, new Date())
    : await repository.change(session, command.id, command, new Date());
  if (result === "ok") return Response.json({ ok: true });
  return Response.json({ error: result === "no-time" ? "Sin tiempo suficiente antes del cierre efectivo." : result === "conflict" ? "La silla está cerrada o los datos cambiaron." : "Acción no disponible." },
    { status: result === "forbidden" ? 403 : result === "not-found" ? 404 : 409 });
}
