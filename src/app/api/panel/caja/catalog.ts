import { and, eq, isNull } from "drizzle-orm";
import { BillingError, type BillingCommandOf } from "@/application/use-cases/billing/contracts";
import { isPublicService } from "@/core/entities/catalog";
import type { StaffSession } from "@/core/entities/staff-access";
import { services } from "@/infrastructure/db/schema";
import { audit, type BillingTransaction } from "./db";

export async function setCountsForGoal(tx: BillingTransaction, actor: StaffSession, command: BillingCommandOf<"setCountsForGoal">) {
  if (actor.role !== "OWNER") throw new BillingError(403, "Solo OWNER puede cambiar la meta del servicio.");
  const [before] = await tx.select().from(services).where(and(eq(services.id, command.serviceId), isNull(services.deletedAt))).for("update");
  if (!before || !isPublicService(before)) throw new BillingError(404, "Servicio inexistente.");
  const [after] = await tx.update(services).set({ countsForGoal: command.countsForGoal }).where(eq(services.id, before.id)).returning();
  await audit(tx, actor, "SERVICE_GOAL_UPDATED", "service", before.id,
    { countsForGoal: before.countsForGoal }, { countsForGoal: after.countsForGoal });
  return { id: after.id, countsForGoal: after.countsForGoal };
}
