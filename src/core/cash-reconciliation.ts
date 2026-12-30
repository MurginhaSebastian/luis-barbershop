export const CASH_TOLERANCE_CENTS = 500;

export function requiresDifferenceReason(differenceCents: number): boolean {
  return Math.abs(differenceCents) > CASH_TOLERANCE_CENTS;
}

export function differenceLabel(cents: number): string {
  if (cents === 0) return "Cuadrada";
  if (Math.abs(cents) <= CASH_TOLERANCE_CENTS) return "Dentro de tolerancia";
  return cents > 0 ? "Sobrante" : "Faltante";
}
