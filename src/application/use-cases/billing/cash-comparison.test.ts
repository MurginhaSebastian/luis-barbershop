import { expect, test } from "vitest";
import { cashComparison, comparisonStart } from "./cash-comparison";

test("compara ventanas consecutivas y meses de Lima; proyecta con los días reales del mes", () => {
  const result = cashComparison([
    { day: "2026-01-01", amountCents: 1000 }, { day: "2026-01-08", amountCents: 2000 },
    { day: "2026-01-15", amountCents: 3000 }, { day: "2026-01-14", amountCents: 4000 },
    { day: "2025-12-31", amountCents: 5000 }, { day: "2026-01-16", amountCents: 9000 },
  ], "7d", "2026-01-15");
  expect(result.periodDelta).toEqual({ currentCents: 7000, previousCents: 2000, deltaCents: 5000, deltaPercent: 250 });
  expect(result.month).toEqual({ currentCents: 10000, previousCents: 5000, deltaCents: 5000, deltaPercent: 100 });
  expect(result.projectedCents).toBe(20667);
  expect(result.weekdayAverageCents).toBe(1500);
  expect(result.weekdayRecords).toBe(2);
});

test("sin base anterior no inventa porcentaje, proyección ni promedio", () => {
  const result = cashComparison([{ day: "2028-02-10", amountCents: 500 }], "30d", "2028-02-10");
  expect(result.month.deltaPercent).toBeNull();
  expect(result.periodDelta?.deltaPercent).toBeNull();
  expect(result.month.deltaCents).toBe(500);
  expect(result.projectedCents).toBeNull();
  expect(result.weekdayAverageCents).toBeNull();
  expect(result.daysInMonth).toBe(29);
  expect(comparisonStart("30d", "2028-02-10")).toBe("2027-12-13");
});
