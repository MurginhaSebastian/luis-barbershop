export const SCHEME_TYPES = ["FIXED_ONLY", "FIXED_PLUS_GOAL_BONUS", "FIXED_PLUS_PERCENTAGE", "PERCENTAGE_ONLY", "CHAIR_OR_ROOM_RENT"] as const;
export const GOAL_METRICS = ["CONCILED_REVENUE", "QUALIFYING_SERVICES_COUNT"] as const;
export const GOAL_BONUS_MODES = ["NONE", "TIER_FIXED_BONUS", "PER_EXTRA_UNIT", "PERCENT_ON_EXCESS"] as const;
export const PAYMENT_METHODS = ["YAPE", "TRANSFER", "CASH"] as const;
export const VALIDATION_STATUSES = ["VERIFIED", "PENDING_VALIDATION", "DISPUTED"] as const;

export interface GoalTier { threshold: number; bonusAmountCents?: number; percent?: number }
export interface CompensationRule {
  schemeType: typeof SCHEME_TYPES[number];
  baseAmountCents: number;
  goalMetric: typeof GOAL_METRICS[number];
  goalBonusMode: typeof GOAL_BONUS_MODES[number];
  goalTiers: GoalTier[];
  applyRetroactive?: boolean;
  serviceCommissionPct: number;
  productCommissionPct: number;
}

export const isValidCents = (value: number) => Number.isSafeInteger(value) && value >= 0;
export const isValidPercentage = (value: number) => value >= 0 && value <= 100 && /^\d+(\.\d{1,2})?$/.test(String(value));
export const tiersAscending = (tiers: readonly GoalTier[]) => tiers.every((tier, index) => index === 0 || tier.threshold > tiers[index - 1].threshold);

export function compatibleGoal(rule: CompensationRule): boolean {
  if (rule.schemeType !== "FIXED_PLUS_GOAL_BONUS" || rule.goalBonusMode === "NONE") return true;
  return !(rule.goalTiers.length === 0 || rule.goalTiers.some(tier =>
    rule.goalBonusMode === "PERCENT_ON_EXCESS" ? tier.percent === undefined : tier.bonusAmountCents === undefined
  ) || (rule.goalBonusMode === "PERCENT_ON_EXCESS" && rule.goalMetric !== "CONCILED_REVENUE"));
}

function requireCents(value: number): number {
  if (!isValidCents(value)) throw new Error("Importe inválido en céntimos");
  return value;
}

export interface CompensationPayment {
  id: string;
  kind: "SERVICE" | "PRODUCT";
  amountCents: number;
  validationStatus: typeof VALIDATION_STATUSES[number];
  countsForGoalSnapshot: boolean;
  /** Pendiente hasta que exista la revisión OWNER de este mismo evento. */
  shortDurationPending: boolean;
  voided?: boolean;
}

export function isEligibleCompensationPayment(payment: Pick<CompensationPayment, "validationStatus" | "shortDurationPending" | "voided">): boolean {
  return payment.validationStatus === "VERIFIED" && !payment.shortDurationPending && !payment.voided;
}

function percentOf(amount: bigint, pct: number): bigint {
  const basisPoints = BigInt(Math.round(pct * 100));
  return (amount * basisPoints + BigInt(5000)) / BigInt(10000);
}

function exactNumber(value: bigint): number {
  return requireCents(Number(value));
}

/** Cobros del profesional y del periodo de vigencia, previamente seleccionados por el llamador. */
export function calculateCompensation(input: CompensationRule, payments: readonly CompensationPayment[]) {
  const rule = input;
  if (!SCHEME_TYPES.includes(rule.schemeType) || !GOAL_METRICS.includes(rule.goalMetric) || !GOAL_BONUS_MODES.includes(rule.goalBonusMode) ||
      !isValidCents(rule.baseAmountCents) || !isValidPercentage(rule.serviceCommissionPct) || !isValidPercentage(rule.productCommissionPct) ||
      (rule.applyRetroactive !== undefined && typeof rule.applyRetroactive !== "boolean") ||
      !tiersAscending(rule.goalTiers) || rule.goalTiers.some(tier => !isValidCents(tier.threshold) ||
        (tier.bonusAmountCents !== undefined && !isValidCents(tier.bonusAmountCents)) ||
        (tier.percent !== undefined && !isValidPercentage(tier.percent))) || !compatibleGoal(rule)) {
    throw new Error("Regla de compensación inválida");
  }
  const ids = new Set<string>();
  let serviceRevenue = BigInt(0);
  let productRevenue = BigInt(0);
  let qualifyingServices = BigInt(0);

  for (const payment of payments) {
    if (ids.has(payment.id)) throw new Error("Cobro duplicado");
    ids.add(payment.id);
    if (!isEligibleCompensationPayment(payment)) continue;
    const amount = BigInt(requireCents(payment.amountCents));
    if (payment.kind === "SERVICE") {
      serviceRevenue += amount;
      if (payment.countsForGoalSnapshot) qualifyingServices++;
    } else {
      productRevenue += amount;
    }
  }

  const goal = rule.goalMetric === "CONCILED_REVENUE" ? serviceRevenue + productRevenue : qualifyingServices;
  const base = BigInt(rule.baseAmountCents);
  let bonus = BigInt(0);
  let commission = BigInt(0);

  if (rule.schemeType === "FIXED_PLUS_GOAL_BONUS") {
    const tier = rule.goalTiers.filter(item => BigInt(item.threshold) <= goal).at(-1);
    if (tier) {
      const excess = rule.applyRetroactive ? goal : goal - BigInt(tier.threshold);
      switch (rule.goalBonusMode) {
        case "TIER_FIXED_BONUS": bonus = BigInt(tier.bonusAmountCents!); break;
        case "PER_EXTRA_UNIT": bonus = excess * BigInt(tier.bonusAmountCents!); break;
        case "PERCENT_ON_EXCESS": bonus = percentOf(excess, tier.percent!); break;
        case "NONE": break;
      }
    }
  }

  if (rule.schemeType === "FIXED_PLUS_PERCENTAGE" || rule.schemeType === "PERCENTAGE_ONLY") {
    commission = percentOf(serviceRevenue, rule.serviceCommissionPct) + percentOf(productRevenue, rule.productCommissionPct);
  }

  const calculated = rule.schemeType === "PERCENTAGE_ONLY" ? commission : base + bonus + commission;
  return {
    totalCents: exactNumber(calculated < base ? base : calculated),
    bonusCents: exactNumber(bonus),
    commissionCents: exactNumber(commission),
    qualifyingServicesCount: exactNumber(qualifyingServices),
    conciledRevenueCents: exactNumber(serviceRevenue + productRevenue),
    goalProgress: exactNumber(goal),
    // En alquiler la base representa el importe del alquiler del periodo.
    rentCents: rule.schemeType === "CHAIR_OR_ROOM_RENT" ? rule.baseAmountCents : 0,
  };
}
