import type { AiAssistantPort } from "@/application/ports/assistant";
import type { IMessagingService } from "@/application/ports/messaging";
import type { AssistantPauseUseCase } from "@/application/use-cases/assistant/assistant-pause";
import { normalizePhone } from "@/core/entities/customer";
import { SHOP_NAME } from "@/core/entities/site";

const COOLDOWN_MS = 30_000;
const REPLY = `Soy el bot IA de ${SHOP_NAME} y por ahora solo leo mensajes de texto. Escríbeme por aquí qué corte y hora deseas.`;

/** Comparte un aviso por chat entre stickers, audios e imágenes, antes de invocar al asistente. */
export class WhatsAppMediaNotice {
  private readonly cooldowns = new Map<string, number>();

  wrap(assistant: AiAssistantPort, messaging: IMessagingService | null, pause: Pick<AssistantPauseUseCase, "active">): AiAssistantPort {
    return {
      handleMessage: async (message) => {
        if (message.media !== "text-only" && message.media !== "audio") return assistant.handleMessage(message);
        const phone = normalizePhone(message.from);
        if (!messaging || await pause.active(phone)) return { kind: "ignored" };

        const now = Date.now();
        for (const [key, until] of this.cooldowns) {
          if (until <= now) this.cooldowns.delete(key);
        }
        if (this.cooldowns.has(phone)) return { kind: "ignored" };

        const until = now + COOLDOWN_MS;
        this.cooldowns.set(phone, until);
        try {
          await messaging.sendText(phone, REPLY);
        } catch (error) {
          if (this.cooldowns.get(phone) === until) this.cooldowns.delete(phone);
          throw error;
        }
        return { kind: "answered" };
      },
    };
  }
}
