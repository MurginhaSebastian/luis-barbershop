import { after } from "next/server";
import { z } from "zod";
import { codeInMessage } from "@/core/entities/confirmation";
import { normalizePhone } from "@/core/entities/customer";
import { MAX_INPUT_CHARS } from "@/application/use-cases/assistant/message-batcher";
import { getUseCases, getWhatsAppConfig, getWhatsAppInbox } from "@/infrastructure/container";
import { isSignedByMeta, sentByApi } from "@/infrastructure/whatsapp/whatsapp-cloud";

// Webhook de WhatsApp: Meta lo llama una vez al configurarlo (GET) y luego con cada mensaje o estado (POST).

const notification = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          field: z.string(),
          value: z.object({
            metadata: z.object({ phone_number_id: z.string() }).optional(),
            messages: z
              .array(
                z.object({
                  id: z.string().min(1).max(200),
                  // Solo cifras con código de país; si el cliente usa nombre de usuario, Meta puede no enviarlo.
                  from: z.string().regex(/^\d{8,15}$/).optional(),
                  type: z.string(),
                  audio: z.object({ id: z.string().max(200) }).optional(),
                  text: z.object({ body: z.string().max(4096) }).optional(),
                  // Botón de respuesta rápida de una plantilla: trae el texto que se le puso al enviarla.
                  button: z.object({ payload: z.string().max(1000) }).optional(),
                  // Botón o lista de un mensaje interactivo (los que envíe el asistente dentro de las 24 h): su id.
                  interactive: z
                    .object({
                      button_reply: z.object({ id: z.string().max(256) }).optional(),
                      list_reply: z.object({ id: z.string().max(200) }).optional(),
                    })
                    .optional(),
                }),
              )
              .optional(),
            // Coexistencia: lo que Luis escribe desde su app (y lo que envía nuestra API) llega como eco.
            statuses: z.array(z.object({ status: z.string(), errors: z.array(z.object({ code: z.number() })).optional() })).optional(),
            message_echoes: z
              .array(z.object({ id: z.string().min(1).max(200), type: z.string().max(50).optional(), to: z.string().max(40).optional(), from: z.string().max(40).optional() }))
              .optional(),
          }),
        }),
      ),
    }),
  ),
});

type Message = NonNullable<z.infer<typeof notification>["entry"][number]["changes"][number]["value"]["messages"]>[number];

const TEXT_ONLY_MEDIA = new Set(["sticker", "audio", "image"]);
const OTHER_MEDIA = new Set(["video", "document"]);

/** Lo que dijo el cliente: el texto, el de la respuesta rápida o el id del botón o la opción que tocó. */
function messageText(m: Message): string | undefined {
  if (m.type === "text") return m.text?.body;
  if (m.type === "button") return m.button?.payload;
  if (m.type === "interactive") return (m.interactive?.button_reply ?? m.interactive?.list_reply)?.id;
  return undefined;
}

export function GET(request: Request) {
  const config = getWhatsAppConfig();
  const params = new URL(request.url).searchParams;
  if (config && params.get("hub.mode") === "subscribe" && params.get("hub.verify_token") === config.verifyToken) {
    return new Response(params.get("hub.challenge") ?? "", { status: 200 });
  }
  return new Response("Forbidden", { status: 403 });
}

export async function POST(request: Request) {
  const config = getWhatsAppConfig();
  if (!config) return new Response("Not found", { status: 404 });

  // La firma se calcula sobre el cuerpo tal cual llegó: antes de interpretar nada.
  const raw = await request.text();
  if (!isSignedByMeta(raw, request.headers.get("x-hub-signature-256"), config.appSecret)) {
    return new Response("Unauthorized", { status: 401 });
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  // Firmado por Meta pero de otro tipo (estados de entrega, otros campos): se acepta para que no reintente.
  const parsed = notification.safeParse(json);
  if (!parsed.success) return new Response("OK", { status: 200 });

  const changes = parsed.data.entry
    .flatMap((entry) => entry.changes)
    .filter((change) => change.value.metadata?.phone_number_id === config.phoneNumberId);
  const messages = changes
    .filter((change) => change.field === "messages")
    .flatMap((change) => change.value.messages ?? [])
    .flatMap((m) => {
      if (!m.from || m.type === "reaction") return [];
      const from = normalizePhone(m.from);
      if (from === config.ownerPhone && m.type === "audio") return [{ batchable: false, message: { id: m.id, from, text: "", media: "audio" as const, audioId: m.audio?.id } }];
      if (TEXT_ONLY_MEDIA.has(m.type)) return [{ batchable: false, message: { id: m.id, from, text: "", media: "text-only" as const } }];
      if (OTHER_MEDIA.has(m.type)) return [{ batchable: false, message: { id: m.id, from, text: "", media: true as const } }];
      const text = messageText(m);
      // Solo el texto escrito se agrupa: los botones y los códigos se atienden al momento.
      return text ? [{ batchable: from !== config.ownerPhone && m.type === "text" && !codeInMessage(text), message: { id: m.id, from, text: text.slice(0, MAX_INPUT_CHARS) } }] : [];
    });

  const { assistantPause, wasSentByApi } = getUseCases();
  try {
    for (const status of changes.flatMap((change) => change.value.statuses ?? [])) {
      console.info("entrega WhatsApp", status.status, status.errors?.map((error) => error.code) ?? []);
    }
    // Un eco que no envió nuestra API es Luis escribiendo a mano: el asistente se calla en ese chat.
    for (const echo of changes.filter((change) => change.field === "smb_message_echoes").flatMap((change) => change.value.message_echoes ?? [])) {
      const phone = echo.to?.replace(/\D/g, "");
      if (config.ownerPhone && [echo.from, echo.to].some((number) => number && normalizePhone(number) === config.ownerPhone)) continue;
      const byApi = sentByApi(echo.id) || await wasSentByApi(echo.id);
      console.info(`eco de WhatsApp: tipo=${echo.type ?? "?"} api=${byApi} cliente=${phone ? `…${phone.slice(-3)}` : "sin número"}`);
      if (!byApi && phone && /^\d{8,15}$/.test(phone)) await assistantPause.luisAttends(phone, echo.id);
    }
    if (messages.length) {
      const inbox = getWhatsAppInbox();
      // Los ids y sus textos quedan guardados antes del 200. El cron recupera los lotes que no terminen.
      const accepted = await inbox.enqueue(messages);
      if (accepted.length) after(() => inbox.schedule(accepted));
    }
  } catch (error) {
    // Con un error, Meta reintenta: lo ya atendido no se repite (processed_messages).
    console.error("webhook de WhatsApp", error);
    return new Response("Error", { status: 500 });
  }
  return new Response("OK", { status: 200 });
}
