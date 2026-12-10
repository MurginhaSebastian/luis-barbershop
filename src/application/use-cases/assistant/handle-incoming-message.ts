import type { AiAssistantPort, IncomingMessage, MessageOutcome } from "@/application/ports/assistant";
import type { IProcessedMessageRepository } from "@/application/ports/repositories/processed-message-repository";

/**
 * Cada mensaje de WhatsApp se atiende una sola vez. Se reclama ANTES de llamar al asistente: con la IA tarda
 * segundos y Meta puede repetir el aviso mientras tanto; el repetido encuentra el mensaje reclamado y no hace nada.
 */
export class HandleIncomingMessageUseCase {
  constructor(private readonly deps: { processedMessages: IProcessedMessageRepository; assistant: AiAssistantPort }) {}

  /** Reclama el mensaje: false si otro aviso ya lo tomó. */
  claim(id: string): Promise<boolean> {
    return this.deps.processedMessages.claim(id);
  }

  async execute(message: IncomingMessage): Promise<MessageOutcome> {
    if (!(await this.claim(message.id))) return { kind: "ignored" };
    return this.handleClaimed(message);
  }

  /** La bandeja persistente conserva el mensaje hasta que termina, incluso si falla el asistente. */
  handleQueued(message: IncomingMessage): Promise<MessageOutcome> {
    return this.deps.assistant.handleMessage(message);
  }

  /** Atiende un mensaje que ya se reclamó con `claim` (el agrupador lo hace tras responderle 200 a Meta). */
  async handleClaimed(message: IncomingMessage, claimedIds: readonly string[] = [message.id]): Promise<MessageOutcome> {
    try {
      return await this.handleQueued(message);
    } catch (error) {
      // Falló antes de terminar (base caída, WhatsApp sin responder): se libera para que el reintento de Meta lo
      // atienda. Confirmar y cancelar no cambian dos veces; una reserva repetida solo choca si es la misma hora,
      // por eso el asistente de IA, una vez que cambió una cita, ya no lanza errores hasta aquí.
      const releases = await Promise.allSettled(claimedIds.map((id) => this.deps.processedMessages.release(id)));
      const failures = releases.flatMap((release) => release.status === "rejected" ? [release.reason] : []);
      if (failures.length) throw new AggregateError([error, ...failures], "No se liberaron todos los mensajes reclamados");
      throw error;
    }
  }
}
