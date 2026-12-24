import { jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import type { OwnerPreparation } from "@/application/use-cases/assistant/owner-action";

export const ownerActions = pgTable("owner_actions", {
  phone: text().primaryKey(),
  preparation: jsonb().$type<OwnerPreparation>().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});
