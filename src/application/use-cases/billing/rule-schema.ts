import { z } from "zod";
import { SCHEME_TYPES, GOAL_METRICS, GOAL_BONUS_MODES, compatibleGoal, isValidPercentage, tiersAscending } from "@/core/compensation";

const cents = z.number().int().nonnegative().safe();
const percentage = z.number().min(0).max(100).refine(isValidPercentage);
export const goalTiersSchema = z.array(z.object({
  threshold: cents,
  bonusAmountCents: cents.optional(),
  percent: percentage.optional(),
}).strict()).refine(tiersAscending, { message: "Los umbrales deben ser únicos y ascendentes" });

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
  if (!compatibleGoal(rule)) ctx.addIssue({ code: "custom", message: "Tramos incompatibles con la modalidad de meta", path: ["goalTiers"] });
});
