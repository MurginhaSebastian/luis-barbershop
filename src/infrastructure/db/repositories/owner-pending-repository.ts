import { eq } from "drizzle-orm";
import type { OwnerPendingStore, OwnerPreparation } from "@/application/use-cases/assistant/owner-action";
import type { Db } from "../client";
import { ownerActions } from "../owner-action-schema";

export class DrizzleOwnerPendingStore implements OwnerPendingStore {
  constructor(private readonly db: Db) {}

  async save(phone: string, preparation: OwnerPreparation, now: Date): Promise<void> {
    const value = { preparation, expiresAt: new Date(now.getTime() + 5 * 60_000) };
    await this.db.insert(ownerActions).values({ phone, ...value }).onConflictDoUpdate({ target: ownerActions.phone, set: value });
  }

  async take(phone: string, now: Date): Promise<OwnerPreparation | "expired" | null> {
    const [row] = await this.db.delete(ownerActions).where(eq(ownerActions.phone, phone)).returning();
    return row ? row.expiresAt > now ? row.preparation : "expired" : null;
  }
}
