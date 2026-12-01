import { eq } from "drizzle-orm";
import type { AssistantPause, IAssistantPauseRepository } from "@/application/ports/repositories/assistant-pause-repository";
import type { Db } from "../client";
import { assistantPauses } from "../schema";

export class DrizzleAssistantPauseRepository implements IAssistantPauseRepository {
  constructor(private readonly db: Db) {}

  async find(phone: string): Promise<AssistantPause | null> {
    const [row] = await this.db.select().from(assistantPauses).where(eq(assistantPauses.phone, phone));
    return row ? { until: row.pausedUntil, reason: row.reason === "luis" ? "luis" : "handoff" } : null;
  }

  async save(phone: string, pause: AssistantPause): Promise<void> {
    await this.db
      .insert(assistantPauses)
      .values({ phone, pausedUntil: pause.until, reason: pause.reason })
      .onConflictDoUpdate({ target: assistantPauses.phone, set: { pausedUntil: pause.until, reason: pause.reason } });
  }

  async remove(phone: string): Promise<void> {
    await this.db.delete(assistantPauses).where(eq(assistantPauses.phone, phone));
  }
}
