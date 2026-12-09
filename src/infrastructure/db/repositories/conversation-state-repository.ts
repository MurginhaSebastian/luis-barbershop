import { eq, sql } from "drizzle-orm";
import type { BookingDraft, ConversationMemory, PendingAction } from "@/infrastructure/assistant/conversation-memory";
import type { Db } from "../client";
import { conversationState as state } from "../schema";

export class DrizzleConversationStateRepository implements ConversationMemory {
  constructor(private readonly db: Db) {}

  async read(phone: string, now: Date): Promise<{ draft: BookingDraft | null; pending: PendingAction | null }> {
    const [row] = await this.db.select().from(state).where(eq(state.phone, phone));
    return {
      draft: row?.draftExpiresAt && row.draftExpiresAt > now ? row.draft : null,
      pending: row?.pendingActionExpiresAt && row.pendingActionExpiresAt > now ? row.pendingAction : null,
    };
  }

  async mergeDraft(phone: string, patch: BookingDraft, now: Date): Promise<void> {
    if (!Object.keys(patch).length) return;
    const draftExpiresAt = new Date(now.getTime() + 45 * 60_000);
    await this.db.insert(state).values({ phone, draft: patch, draftExpiresAt }).onConflictDoUpdate({
      target: state.phone,
      set: {
        draft: sql`(case when ${state.draftExpiresAt} > ${now.toISOString()}::timestamptz then coalesce(${state.draft}, '{}'::jsonb)
          else '{}'::jsonb end) || excluded.draft`,
        draftExpiresAt,
      },
    });
  }

  async savePending(phone: string, action: PendingAction, now: Date): Promise<void> {
    const expiresAt = now.getTime() + 30 * 60_000;
    const pending = {
      pendingAction: action,
      pendingActionExpiresAt: new Date(action.kind === "APPOINTMENT_PROPOSAL"
        ? Math.min(expiresAt, action.proposal.expiresAt) : expiresAt),
    };
    await this.db.insert(state).values({ phone, ...pending })
      .onConflictDoUpdate({ target: state.phone, set: pending });
  }

  async takePending(phone: string, now: Date): Promise<PendingAction | "expired" | null> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.select({ action: state.pendingAction, expiresAt: state.pendingActionExpiresAt })
        .from(state).where(eq(state.phone, phone)).for("update");
      if (!row?.action) return null;
      await tx.update(state).set({ pendingAction: null, pendingActionExpiresAt: null }).where(eq(state.phone, phone));
      return row.expiresAt && row.expiresAt > now ? row.action : "expired";
    });
  }

  async clearPending(phone: string): Promise<void> {
    await this.db.update(state).set({ pendingAction: null, pendingActionExpiresAt: null }).where(eq(state.phone, phone));
  }

  async clearDraft(phone: string): Promise<void> {
    await this.db.update(state).set({ draft: null, draftExpiresAt: null }).where(eq(state.phone, phone));
  }
}
