import { asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { IncomingMessage } from "@/application/ports/assistant";
import type { IProcessedMessageRepository } from "@/application/ports/repositories/processed-message-repository";
import type { Db } from "../client";
import { processedMessages } from "../schema";

export type QueuedMessage = NonNullable<typeof processedMessages.$inferSelect.pendingMessage>;

export class DrizzleProcessedMessageRepository implements IProcessedMessageRepository {
  constructor(private readonly db: Db) {}

  async claim(messageId: string): Promise<boolean> {
    // La clave primaria decide: de dos inserciones simultáneas solo una devuelve fila.
    const rows = await this.db
      .insert(processedMessages)
      .values({ messageId })
      .onConflictDoNothing()
      .returning({ id: processedMessages.messageId });
    return rows.length > 0;
  }

  async contains(messageId: string): Promise<boolean> {
    const rows = await this.db.select({ id: processedMessages.messageId }).from(processedMessages)
      .where(eq(processedMessages.messageId, messageId)).limit(1);
    return rows.length > 0;
  }

  async release(messageId: string): Promise<void> {
    await this.db.delete(processedMessages).where(eq(processedMessages.messageId, messageId));
  }

  async enqueue(messages: readonly QueuedMessage[]): Promise<QueuedMessage[]> {
    if (!messages.length) return [];
    const rows = await this.db.insert(processedMessages)
      .values(messages.map((pendingMessage) => ({ messageId: pendingMessage.message.id, pendingMessage })))
      .onConflictDoNothing().returning({ id: processedMessages.messageId });
    const inserted = new Set(rows.map(({ id }) => id));
    return messages.filter(({ message }) => inserted.delete(message.id));
  }

  async queued(): Promise<QueuedMessage[]> {
    const rows = await this.db.select({ payload: processedMessages.pendingMessage }).from(processedMessages)
      .where(isNotNull(processedMessages.pendingMessage)).orderBy(asc(processedMessages.processedAt), asc(processedMessages.messageId));
    return rows.flatMap(({ payload }) => payload ? [payload] : []);
  }

  async runQueued<T>(phone: string, ids: readonly string[], handle: (messages: IncomingMessage[]) => Promise<T>): Promise<T | undefined> {
    return this.db.transaction(async (tx) => {
      // Durante un despliegue pueden convivir dos procesos; PostgreSQL serializa ambos para el mismo chat.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${phone}, 1))`);
      const rows = await tx.select({ id: processedMessages.messageId, payload: processedMessages.pendingMessage })
        .from(processedMessages).where(inArray(processedMessages.messageId, ids));
      const byId = new Map(rows.flatMap(({ id, payload }) => payload ? [[id, payload.message] as const] : []));
      const pending = ids.flatMap((id) => {
        const message = byId.get(id);
        return message?.from === phone ? [message] : [];
      });
      if (pending.length === 0) return;
      const outcome = await handle(pending);
      await tx.update(processedMessages).set({ pendingMessage: null }).where(inArray(processedMessages.messageId, pending.map(({ id }) => id)));
      return outcome;
    });
  }
}
