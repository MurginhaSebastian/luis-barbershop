import { and, desc, eq, gt, gte, isNull, lt, lte, or, sql } from "drizzle-orm";
import { positiveGoalThresholds, staffGoalPeriod, staffGoalProgress, type StaffGoalProgress } from "@/application/use-cases/billing/staff-goal-progress";
import type { StaffSession } from "@/core/entities/staff-access";
import { shopDateOf } from "@/core/scheduling/availability";
import type { Db } from "@/infrastructure/db/client";
import { appointments, ownerAlertReviews, servicePayments, staffCompensationRules } from "@/infrastructure/db/schema";

/** Solo se invoca en servidor con la sesión autenticada. Los importes no salen del cálculo. */
export async function readStaffGoalProgress(db: Db, session: StaffSession, now: Date): Promise<StaffGoalProgress | null> {
  if (session.role !== "STAFF") return null;
  const today = shopDateOf(now);
  const [rule] = await db.select({
    schemeType: staffCompensationRules.schemeType, goalMetric: staffCompensationRules.goalMetric,
    goalTiers: staffCompensationRules.goalTiers, payPeriod: staffCompensationRules.payPeriod,
    showGoalProgressToStaff: staffCompensationRules.showGoalProgressToStaff,
    effectiveFrom: staffCompensationRules.effectiveFrom, effectiveTo: staffCompensationRules.effectiveTo,
  }).from(staffCompensationRules).where(and(
    eq(staffCompensationRules.staffId, session.staffId),
    lte(staffCompensationRules.effectiveFrom, today),
    or(isNull(staffCompensationRules.effectiveTo), gt(staffCompensationRules.effectiveTo, today)),
  )).orderBy(desc(staffCompensationRules.effectiveFrom)).limit(1);
  if (!rule) return null;
  const period = staffGoalPeriod(rule, now);
  if (!period || (rule.goalMetric === "CONCILED_REVENUE" && !positiveGoalThresholds(rule).length)) return null;

  const payments = await db.select({
    amountCents: servicePayments.amountCents,
    validationStatus: servicePayments.validationStatus,
    countsForGoalSnapshot: servicePayments.countsForGoalSnapshot,
    voided: sql<boolean>`${appointments.voidedAt} is not null`,
    shortDurationPending: sql<boolean>`${appointments.shortDurationFlag} and not exists (
      select 1 from ${ownerAlertReviews}
      where ${ownerAlertReviews.kind} = 'short-cut'
        and ${ownerAlertReviews.subjectId} = ${appointments.id}
        and ${ownerAlertReviews.eventAt} = date_trunc('milliseconds', ${appointments.completedAt})
    )`,
  }).from(servicePayments).innerJoin(appointments, eq(appointments.id, servicePayments.appointmentId))
    .where(and(eq(appointments.barberId, session.staffId), gte(servicePayments.createdAt, period.start),
      lt(servicePayments.createdAt, period.end), lte(servicePayments.createdAt, now)));
  return staffGoalProgress(rule, now, payments);
}
