import { eq, lt } from "drizzle-orm";
import type { AssistantPause, IAssistantPauseRepository } from "@/application/ports/repositories/assistant-pause-repository";
import type { Db } from "../client";
import { assistantPauses, processedMessages } from "../schema";

export class DrizzleAssistantPauseRepository implements IAssistantPauseRepository {
  constructor(private readonly db: Db) {}

  async find(phone: string): Promise<AssistantPause | null> {
    const [row] = await this.db.select().from(assistantPauses).where(eq(assistantPauses.phone, phone));
    return row ? { until: row.pausedUntil, reason: row.reason === "luis" ? "luis" : "handoff" } : null;
  }

  async save(phone: string, pause: AssistantPause, echoId?: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      if (echoId) {
        const first = await tx.insert(processedMessages).values({ messageId: "echo:" + echoId })
          .onConflictDoNothing().returning({ id: processedMessages.messageId });
        if (!first.length) return;
      }
      await tx
        .insert(assistantPauses)
        .values({ phone, pausedUntil: pause.until, reason: pause.reason })
        .onConflictDoUpdate({
          target: assistantPauses.phone,
          set: { pausedUntil: pause.until, reason: pause.reason },
          setWhere: lt(assistantPauses.pausedUntil, pause.until),
        });
    });
  }

  async remove(phone: string): Promise<void> {
    await this.db.delete(assistantPauses).where(eq(assistantPauses.phone, phone));
  }
}
