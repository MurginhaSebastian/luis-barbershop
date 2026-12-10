import type { IncomingMessage } from "@/application/ports/assistant";

export const MAX_INPUT_CHARS = 800;
export const DEBOUNCE_MS = 4_000;
const MAX_WAIT_MS = 10_000;

interface Batch {
  messages: IncomingMessage[];
  debounce?: ReturnType<typeof setTimeout>;
  deadline: ReturnType<typeof setTimeout>;
  waiters: { resolve: () => void; reject: (error: unknown) => void }[];
}

/**
 * Junta los textos que un mismo celular manda seguidos y los entrega como uno solo, para gastar una llamada al
 * modelo en vez de varias. Espera desde el último mensaje con un tope desde el primero. Los lotes listos y
 * mensajes directos se ejecutan en serie por celular.
 */
export class MessageBatcher {
  private readonly batches = new Map<string, Batch>();

  private readonly inFlight = new Map<string, Promise<unknown>>();
  private readonly pending = new Map<string, Promise<void>>();

  constructor(
    private readonly options: {
      delayMs?: number;
      flush: (message: IncomingMessage, claimedIds: readonly string[]) => Promise<unknown>;
    },
  ) {}

  /** Se resuelve cuando el lote al que pertenece el mensaje terminó de atenderse; se rechaza si falla. */
  add(message: IncomingMessage, immediate = false): Promise<void> {
    const existing = this.pending.get(message.id);
    if (existing) return existing;
    const { delayMs = DEBOUNCE_MS } = this.options;
    const work = new Promise<void>((resolve, reject) => {
      if (immediate) {
        void this.run(message.from, [message], [{ resolve, reject }]);
        return;
      }
      let batch = this.batches.get(message.from);
      if (batch) clearTimeout(batch.debounce);
      else {
        batch = { messages: [], waiters: [], deadline: setTimeout(() => void this.flush(message.from), MAX_WAIT_MS) };
        this.batches.set(message.from, batch);
      }
      batch.messages.push(message);
      batch.waiters.push({ resolve, reject });
      batch.debounce = setTimeout(() => void this.flush(message.from), delayMs);
    }).finally(() => this.pending.delete(message.id));
    this.pending.set(message.id, work);
    return work;
  }

  private async flush(from: string): Promise<void> {
    const batch = this.batches.get(from);
    if (!batch) return;
    this.batches.delete(from);
    clearTimeout(batch.debounce);
    clearTimeout(batch.deadline);
    await this.run(from, batch.messages, batch.waiters);
  }

  private async run(from: string, messages: IncomingMessage[], waiters: Batch["waiters"]) {
    const ids = messages.map((message) => message.id);
    const previous = this.inFlight.get(from);
    const work = (previous ?? Promise.resolve()).catch(() => undefined)
      .then(() => this.options.flush(joinMessages(messages), ids));
    this.inFlight.set(from, work);
    try {
      await work;
      for (const w of waiters) w.resolve();
    } catch (error) {
      for (const w of waiters) w.reject(error);
    } finally {
      if (this.inFlight.get(from) === work) this.inFlight.delete(from);
    }
  }
}

export function joinMessages(messages: readonly IncomingMessage[]): IncomingMessage {
  return { ...messages.at(-1)!, text: messages.map(({ text }) => text).join("\n").slice(0, MAX_INPUT_CHARS) };
}
