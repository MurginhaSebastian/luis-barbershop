import { isEligibleCompensationPayment, isValidCents, type CompensationPayment, type CompensationRule } from "@/core/compensation";
import { addDays, shopDateOf, shopDayRange, shopWeekday } from "@/core/scheduling/availability";

type PeriodLabel = "Hoy" | "Esta semana" | "Esta quincena" | "Este mes";
type ProgressRule = Pick<CompensationRule, "schemeType" | "goalMetric" | "goalTiers"> & {
  showGoalProgressToStaff: boolean;
  payPeriod: string;
  effectiveFrom: string;
  effectiveTo: string | null;
};

type ProgressPayment = Pick<CompensationPayment, "amountCents" | "validationStatus" | "countsForGoalSnapshot" | "shortDurationPending" | "voided">;

/** Único DTO autorizado para la tarjeta; no incluye importes ni reglas. */
export type StaffGoalProgress = {
  mode: "PERCENT_ONLY";
  periodLabel: PeriodLabel;
  progressPct: number;
  goalReached: boolean;
  pendingCount: number;
} | {
  mode: "SERVICES_COUNT";
  periodLabel: PeriodLabel;
  validatedCount: number;
  pendingCount: number;
  targetCount: number | null;
  progressPct: number | null;
  goalReached: boolean;
};

export function staffGoalPeriod(rule: ProgressRule, now: Date) {
  const today = shopDateOf(now);
  if (!rule.showGoalProgressToStaff || rule.effectiveFrom > today || (rule.effectiveTo && rule.effectiveTo <= today)) return null;
  const first = today.slice(0, 7) + "-01";
  const nextMonth = addDays(first, 32).slice(0, 7) + "-01";
  let start: string, end: string, periodLabel: PeriodLabel;
  switch (rule.payPeriod) {
    case "DAILY":
      start = today; end = addDays(today, 1); periodLabel = "Hoy"; break;
    case "WEEKLY":
      start = addDays(today, -((shopWeekday(today) + 6) % 7)); end = addDays(start, 7); periodLabel = "Esta semana"; break;
    case "BIWEEKLY":
      start = Number(today.slice(8)) <= 15 ? first : today.slice(0, 7) + "-16";
      end = start === first ? today.slice(0, 7) + "-16" : nextMonth; periodLabel = "Esta quincena"; break;
    case "MONTHLY":
      start = first; end = nextMonth; periodLabel = "Este mes"; break;
    default: return null;
  }
  // Una nueva vigencia no hereda cobros de la regla anterior.
  if (rule.effectiveFrom > start) start = rule.effectiveFrom;
  if (rule.effectiveTo && rule.effectiveTo < end) end = rule.effectiveTo;
  return { start: shopDayRange(start).start, end: shopDayRange(end).start, periodLabel };
}

export function positiveGoalThresholds(rule: ProgressRule): number[] {
  return rule.schemeType === "FIXED_PLUS_GOAL_BONUS"
    ? [...new Set(rule.goalTiers.map(tier => tier.threshold).filter(value => isValidCents(value) && value > 0))].sort((a, b) => a - b)
    : [];
}

export function staffGoalProgress(rule: ProgressRule | null, now: Date, payments: readonly ProgressPayment[]): StaffGoalProgress | null {
  if (!rule) return null;
  const period = staffGoalPeriod(rule, now);
  if (!period) return null;
  const thresholds = positiveGoalThresholds(rule);
  if (rule.goalMetric === "CONCILED_REVENUE" && thresholds.length === 0) return null;
  const eligible = payments.filter(isEligibleCompensationPayment);
  const pendingCount = payments.filter(payment => payment.validationStatus === "PENDING_VALIDATION").length;
  const validatedCount = eligible.filter(payment => payment.countsForGoalSnapshot).length;
  const advance = rule.goalMetric === "CONCILED_REVENUE"
    ? eligible.reduce((total, payment) => total + BigInt(payment.amountCents), BigInt(0))
    : BigInt(validatedCount);
  const next = thresholds.find(threshold => BigInt(threshold) > advance);
  const target = next ?? thresholds.at(-1) ?? null;
  const goalReached = target !== null && next === undefined;
  const progressPct = target === null ? null : goalReached ? 100 : Number(advance * BigInt(100) / BigInt(target));
  if (rule.goalMetric === "CONCILED_REVENUE") {
    if (progressPct === null) return null;
    return { mode: "PERCENT_ONLY", periodLabel: period.periodLabel, progressPct, goalReached, pendingCount };
  }
  return { mode: "SERVICES_COUNT", periodLabel: period.periodLabel, validatedCount, pendingCount, targetCount: target, progressPct, goalReached };
}
