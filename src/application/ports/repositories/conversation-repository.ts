import type { AppointmentProposal } from "@/application/use-cases/assistant/bot-tool-executor";

const PROPOSAL_PREFIX = "[[appointment-proposal]]";

export function proposalTurn(text: string, proposal: AppointmentProposal): string {
  return PROPOSAL_PREFIX + JSON.stringify({ text, proposal });
}

export function readProposalTurn(content: string): { text: string; proposal?: AppointmentProposal } {
  if (!content.startsWith(PROPOSAL_PREFIX)) return { text: content };
  try {
    return JSON.parse(content.slice(PROPOSAL_PREFIX.length));
  } catch {
    return { text: content };
  }
}

/** Un turno de la conversación con el asistente de IA: lo que escribió el cliente o lo que le respondió. */
export interface ConversationTurn {
  role: "user" | "assistant";
  content: string;
}

export interface IConversationRepository {
  /** Los últimos `limit` turnos de ese celular desde `since`, del más antiguo al más nuevo. */
  recent(phone: string, since: Date, limit: number): Promise<ConversationTurn[]>;
  /** Todos los turnos de todos los celulares desde `since`, del más antiguo al más nuevo (por id): para el panel de chats. */
  since(since: Date): Promise<(ConversationTurn & { phone: string; at: Date })[]>;
  /** Cuántos mensajes de este celular (solo los del cliente) hay desde `since`: para limitar el uso. */
  countUserTurns(phone: string, since: Date): Promise<number>;
  /** Guarda los turnos en orden y borra los de cualquier celular anteriores a `forgetBefore`. */
  append(phone: string, turns: readonly ConversationTurn[], at: Date, forgetBefore: Date): Promise<void>;
}
