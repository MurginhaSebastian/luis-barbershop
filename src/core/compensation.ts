import { z } from "zod";

export const SCHEME_TYPES = ["FIXED_ONLY", "FIXED_PLUS_GOAL_BONUS", "FIXED_PLUS_PERCENTAGE", "PERCENTAGE_ONLY", "CHAIR_OR_ROOM_RENT"] as const;
export const GOAL_METRICS = ["CONCILED_REVENUE", "QUALIFYING_SERVICES_COUNT"] as const;
export const GOAL_BONUS_MODES = ["NONE", "TIER_FIXED_BONUS", "PER_EXTRA_UNIT", "PERCENT_ON_EXCESS"] as const;
export const PAYMENT_METHODS = ["YAPE", "TRANSFER", "CASH"] as const;
export const VALIDATION_STATUSES = ["VERIFIED", "PENDING_VALIDATION", "DISPUTED"] as const;

const cents = z.number().int().nonnegative().safe();
const percentage = z.number().min(0).max(100).refine(value => /^\d+(\.\d{1,2})?$/.test(String(value)));
export const goalTiersSchema = z.array(z.object({
  threshold: cents,
  bonusAmountCents: cents.optional(),
  percent: percentage.optional(),
}).strict()).refine(tiers => tiers.every((tier, index) => index === 0 || tier.threshold > tiers[index - 1].threshold), {
  message: "Los umbrales deben ser únicos y ascendentes",
});
export type GoalTier = z.infer<typeof goalTiersSchema>;

export const compensationRuleSchema = z.object({
  schemeType: z.enum(SCHEME_TYPES),
  baseAmountCents: cents,
  goalMetric: z.enum(GOAL_METRICS),
  goalBonusMode: z.enum(GOAL_BONUS_MODES),
  goalTiers: goalTiersSchema,
  applyRetroactive: z.boolean().default(false),
  serviceCommissionPct: percentage,
  productCommissionPct: percentage,
}).superRefine((rule, ctx) => {
  if (rule.schemeType !== "FIXED_PLUS_GOAL_BONUS" || rule.goalBonusMode === "NONE") return;
  if (rule.goalTiers.length === 0 || rule.goalTiers.some(tier =>
    rule.goalBonusMode === "PERCENT_ON_EXCESS" ? tier.percent === undefined : tier.bonusAmountCents === undefined
  ) || (rule.goalBonusMode === "PERCENT_ON_EXCESS" && rule.goalMetric !== "CONCILED_REVENUE")) {
    ctx.addIssue({ code: "custom", message: "Tramos incompatibles con la modalidad de meta", path: ["goalTiers"] });
  }
});

export type CompensationRule = z.input<typeof compensationRuleSchema>;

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

function percentOf(amount: bigint, pct: number): bigint {
  const basisPoints = BigInt(Math.round(pct * 100));
  return (amount * basisPoints + BigInt(5000)) / BigInt(10000);
}

function exactNumber(value: bigint): number {
  return cents.parse(Number(value));
}

/** Cobros del profesional y del periodo de vigencia, previamente seleccionados por el llamador. */
export function calculateCompensation(input: CompensationRule, payments: readonly CompensationPayment[]) {
  const rule = compensationRuleSchema.parse(input);
  const ids = new Set<string>();
  let serviceRevenue = BigInt(0);
  let productRevenue = BigInt(0);
  let qualifyingServices = BigInt(0);

  for (const payment of payments) {
    if (ids.has(payment.id)) throw new Error("Cobro duplicado");
    ids.add(payment.id);
    if (payment.validationStatus !== "VERIFIED" || payment.shortDurationPending || payment.voided) continue;
    const amount = BigInt(cents.parse(payment.amountCents));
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
