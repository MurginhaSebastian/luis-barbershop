import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { getUseCases, getWhatsAppConfig, getWhatsAppInbox } from "@/infrastructure/container";

// Ciclo de confirmaciones y cierre de citas terminadas (ConfirmationCycleUseCase).
// Lo llama un programador cada 5 minutos (Vercel Cron, Railway, cron-job.org…) con la cabecera
// `Authorization: Bearer <CRON_SECRET>`.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !sameSecret(request.headers.get("authorization"), `Bearer ${secret}`)) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (getWhatsAppConfig()) {
    after(() => getWhatsAppInbox().recover().catch((error) => console.error("recuperación de mensajes de WhatsApp", error)));
  }
  const report = await getUseCases().confirmationCycle.run();
  if (report.failed > 0) console.error("ciclo de confirmaciones: avisos que no salieron", report);
  return Response.json(report);
}

function sameSecret(received: string | null, expected: string): boolean {
  const a = Buffer.from(received ?? "");
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
