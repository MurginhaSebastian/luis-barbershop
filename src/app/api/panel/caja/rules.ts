import { desc, eq, sql } from "drizzle-orm";
import { BillingError, type BillingCommandOf } from "@/application/use-cases/billing/contracts";
import { planRuleTransition } from "@/application/use-cases/billing/rules";
import type { StaffSession } from "@/core/entities/staff-access";
import { shopDateOf } from "@/core/scheduling/availability";
import { barbers, staffCompensationRules } from "@/infrastructure/db/schema";
import { audit, type BillingTransaction } from "./db";

export async function replaceRule(tx: BillingTransaction, actor: StaffSession, command: BillingCommandOf<"replaceRule">, now: Date) {
  const [professional] = await tx.select({ id: barbers.id, active: barbers.active, isDemo: barbers.isDemo })
    .from(barbers).where(eq(barbers.id, command.staffId)).for("update");
  if (!professional?.active || professional.isDemo) throw new BillingError(404, "Profesional inexistente o inactivo.");
  if (command.rule.baseAmountCents > 2147483647) throw new BillingError(400, "Importe base fuera de rango.");
  const [previous] = await tx.select().from(staffCompensationRules).where(eq(staffCompensationRules.staffId, command.staffId))
    .orderBy(desc(staffCompensationRules.effectiveFrom)).limit(1).for("update");
  const closing = planRuleTransition(previous, command.effectiveFrom, shopDateOf(now));
  if (closing) {
    await tx.update(staffCompensationRules).set({ effectiveTo: closing.effectiveTo, updatedAt: now })
      .where(eq(staffCompensationRules.id, closing.id));
    await audit(tx, actor, "COMPENSATION_RULE_ENDED", "staff_compensation_rule", closing.id,
      { effectiveTo: null }, { effectiveTo: closing.effectiveTo });
  }
  const [created] = await tx.insert(staffCompensationRules).values({
    // Los tramos validados se almacenan como un único array JSON.
    ...command.rule, goalTiers: sql`${JSON.stringify(command.rule.goalTiers)}::jsonb`,
    staffId: command.staffId, effectiveFrom: command.effectiveFrom, payPeriod: command.payPeriod,
    showGoalProgressToStaff: command.showGoalProgressToStaff, notes: command.notes,
    createdByStaffId: actor.staffId, createdAt: now, updatedAt: now,
  }).returning();
  await audit(tx, actor, "COMPENSATION_RULE_CREATED", "staff_compensation_rule", created.id, null, created);
  return created;
}
