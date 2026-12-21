import { z } from "zod";
import { getPanelSession } from "@/app/panel/session";
import { isPanelOrigin } from "@/app/panel/origin";
import { getUseCases } from "@/infrastructure/container";

const commandSchema = z.strictObject({ action: z.enum(["preview", "close", "reopen"]) });

export async function GET(): Promise<Response> {
  const session = await getPanelSession();
  if (!session) return Response.json({ error: "Inicia sesión para continuar." }, { status: 401 });
  return Response.json(await getUseCases().earlyClosure.status(), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request): Promise<Response> {
  const session = await getPanelSession();
  if (!session) return Response.json({ error: "Inicia sesión para continuar." }, { status: 401 });
  if (session.role !== "OWNER" || !isPanelOrigin(request.headers)) {
    return Response.json({ error: "Acceso denegado." }, { status: 403 });
  }
  const parsed = commandSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Acción incorrecta." }, { status: 400 });
  const closure = getUseCases().earlyClosure;
  if (parsed.data.action === "preview") return Response.json({ pending: await closure.countPending() });
  await closure.setClosed(parsed.data.action === "close");
  return Response.json({ ok: true });
}
