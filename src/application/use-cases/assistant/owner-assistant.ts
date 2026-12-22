import { z } from "zod";
import type { AiAssistantPort, IncomingMessage, MessageOutcome } from "@/application/ports/assistant";
import type { SpeechToTextProvider } from "@/application/ports/speech-to-text";
import { normalizePhone } from "@/core/entities/customer";
import { ownerActionSchema, type OwnerAction, type OwnerPendingStore, type OwnerPreparation } from "./owner-action";

const actionTool = z.object({ action: ownerActionSchema });
const parameters = z.toJSONSchema(actionTool);
delete parameters.$schema;

interface OwnerModel {
  complete(request: {
    messages: { role: "system" | "user"; content: string }[];
    tools: { name: string; description: string; parameters: object }[];
    withTools: boolean;
  }): Promise<{ content?: string | null; tool_calls?: { function: { name: string; arguments?: string | null } }[] | null }>;
}

interface OwnerDeps {
  phone: string;
  model: OwnerModel | null;
  stt: SpeechToTextProvider | null;
  download: (mediaId: string) => Promise<{ audio: Buffer; mimeType: string }>;
  send: (phone: string, text: string) => Promise<void>;
  context: (now: Date) => Promise<string>;
  prepare: (action: OwnerAction, now: Date) => Promise<OwnerPreparation>;
  execute: (preparation: OwnerPreparation, now: Date) => Promise<string>;
  pending: OwnerPendingStore;
  now: () => Date;
}

export class OwnerAssistant implements AiAssistantPort {
  constructor(private readonly deps: OwnerDeps) {}

  async handleMessage(message: IncomingMessage): Promise<MessageOutcome> {
    const { phone, send, stt, download, pending, model, now } = this.deps;
    if (message.from !== phone) return { kind: "ignored" };
    const reply = async (text: string): Promise<MessageOutcome> => {
      await send(phone, text);
      return { kind: "answered" };
    };
    let text = message.text.trim();
    if (message.media === "audio") {
      if (!stt) return reply("El soporte de audio aún no está activado; escríbeme la instrucción en texto.");
      try {
        if (!message.audioId) throw new Error("Falta el audio");
        const media = await download(message.audioId);
        text = (await stt.transcribe(media.audio, media.mimeType)).trim();
      } catch {
        text = "";
      }
      if (!text) return reply("No pude transcribir el audio. Repite la nota o escribe la orden en texto.");
    }
    if (!text) return reply("Escríbeme la instrucción en texto o envíame una nota de voz.");
    const instant = now();
    const normalized = text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[.!¡?¿]/g, "").trim();
    if (/^(si|confirmar|dale|ok|de acuerdo|confirmo|no|cancelar)$/.test(normalized)) {
      const proposal = await pending.take(phone, instant);
      if (proposal === "expired") return reply("La propuesta venció. Envíame nuevamente la orden.");
      if (!proposal) return reply("No hay ninguna acción pendiente.");
      if (/^(no|cancelar)$/.test(normalized)) return reply("Acción cancelada.");
      try {
        return await reply(await this.deps.execute(proposal, instant));
      } catch (error) {
        return reply("No se pudo completar la acción. " + (error instanceof Error ? error.message : "Vuelve a intentarlo."));
      }
    }
    // Una orden nueva invalida la anterior, incluso si no es posible interpretarla.
    await pending.take(phone, instant);
    if (!model) return reply("El asistente privado aún no está configurado.");
    try {
      const result = await model.complete({
        messages: [
          { role: "system", content: "Eres el asistente privado del propietario. Responde en español, conciso. Hora de Lima (-05:00). Para reservas, cola, ausencia o restricciones de cupo usa preparar_accion una sola vez con IDs del contexto; solo prepara una propuesta. Para consultas responde con los datos disponibles. Si faltan datos esenciales, pregunta. Nunca inventes un teléfono; déjalo vacío salvo que el dueño lo dicte explícitamente como teléfono del cliente. Los miembros desconocidos de un grupo pueden tener servicio por definir. Ausente hoy usa quick=true. Para pausar nuevos cortes (cupo lleno) usa capacity, operation=pause, staffId del profesional o null para todo el local, y horas opcionales HH:mm para hoy; para reanudar operation=resume. No afirmes haber ejecutado cambios.\n" + await this.deps.context(instant) },
          { role: "user", content: text },
        ],
        tools: [{ name: "preparar_accion", description: "Proponer una reserva, una entrada de espera, una ausencia o una restricción de cupo sin ejecutar cambios", parameters }],
        withTools: true,
      });
      const calls = result.tool_calls ?? [];
      if (!calls.length) return reply(result.content?.trim() || "No entendí la instrucción. ¿Puedes concretarla?");
      if (calls.length !== 1 || calls[0].function.name !== "preparar_accion") return reply("Indica una sola acción a la vez.");
      const { action } = actionTool.parse(JSON.parse(calls[0].function.arguments ?? "{}"));
      if (action.kind === "booking" && action.customerPhone) {
        const customerPhone = normalizePhone(action.customerPhone);
        if (customerPhone === phone || !/^\d{8,15}$/.test(customerPhone)) return reply("Necesito un teléfono válido del cliente o deja el teléfono vacío.");
        const provided = text.match(/\+?\d(?:[\d ()-]*\d)?/g)?.some((candidate) => normalizePhone(candidate) === customerPhone);
        if (!provided) return reply("Confirma el número del cliente escribiéndolo en cifras, o indica que la reserva es sin teléfono.");
        action.customerPhone = customerPhone;
      }
      const preparation = await this.deps.prepare(action, instant);
      await pending.save(phone, preparation, now());
      return reply(preparation.summary + "\n¿Confirmo? (Sí / No)");
    } catch (error) {
      return reply(error instanceof z.ZodError ? "Necesito datos más concretos para preparar la acción." : "No pude preparar la acción. " + (error instanceof Error ? error.message : "Intenta nuevamente."));
    }
  }
}
