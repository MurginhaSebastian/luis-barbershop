export type PauseReason = "luis" | "handoff";

export interface AssistantPause {
  until: Date;
  reason: PauseReason;
}

/** Chats donde el asistente se calla porque Luis atiende. El celular llega ya normalizado. */
export interface IAssistantPauseRepository {
  find(phone: string): Promise<AssistantPause | null>;
  /** Inserta o sobrescribe la pausa de ese celular. */
  save(phone: string, pause: AssistantPause, echoId?: string): Promise<void>;
  remove(phone: string): Promise<void>;
}
