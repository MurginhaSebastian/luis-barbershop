import { BillingError } from "./contracts";

interface RulePeriod {
  id: string;
  effectiveFrom: string;
  effectiveTo: string | null;
}

/** Las fechas representan días de Lima; effectiveTo es exclusivo. */
export function planRuleTransition(previous: RulePeriod | undefined, effectiveFrom: string, today: string) {
  if (effectiveFrom < today) throw new BillingError(409, "La nueva regla no puede modificar periodos pasados.");
  if (previous && (effectiveFrom <= previous.effectiveFrom || (previous.effectiveTo !== null && effectiveFrom < previous.effectiveTo))) {
    throw new BillingError(409, "La vigencia debe comenzar después de la última regla y respetar los periodos cerrados.");
  }
  return previous?.effectiveTo === null ? { id: previous.id, effectiveTo: effectiveFrom } : null;
}
