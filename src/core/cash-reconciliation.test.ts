import { expect, test } from "vitest";
import { differenceLabel, requiresDifferenceReason } from "./cash-reconciliation";

test.each([
  [0, "Cuadrada", false], [1, "Dentro de tolerancia", false], [-200, "Dentro de tolerancia", false],
  [200, "Dentro de tolerancia", false], [201, "Dentro de tolerancia", false], [-201, "Dentro de tolerancia", false],
  [500, "Dentro de tolerancia", false], [-500, "Dentro de tolerancia", false], [501, "Sobrante", true], [-501, "Faltante", true],
] as const)("conciliación de %s céntimos", (amount, label, required) => {
  expect(differenceLabel(amount)).toBe(label);
  expect(requiresDifferenceReason(amount)).toBe(required);
});
