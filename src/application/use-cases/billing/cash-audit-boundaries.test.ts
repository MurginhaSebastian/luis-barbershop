import { expect, test } from "vitest";
import { cashAnalytics, cashPeriodDays, type BiPayment } from "./cash-bi";
import { cashComparison } from "./cash-comparison";
import { CASH_TOLERANCE_CENTS, differenceLabel, requiresDifferenceReason } from "@/core/cash-reconciliation";

const payment = (createdAt: string): BiPayment => ({
  appointmentId: "demo-turno", staffId: "demo-staff", staffName: "Profesional de prueba", area: "BARBERIA",
  serviceNameSnapshot: "Servicio de prueba", amountCents: 100, method: "CASH", validationStatus: "VERIFIED",
  createdAt: new Date(createdAt),
});

test("los cobros a las 22:00 y 23:59 de Lima permanecen en el mismo día aunque cambie UTC", () => {
  const payments = [payment("2027-01-02T03:00:00Z"), payment("2027-01-02T04:59:59Z"), payment("2027-01-02T05:00:00Z")];
  const days = cashPeriodDays("7d", "2027-01-02");
  const { trend } = cashAnalytics(payments, [], days);
  expect(trend.slice(-2)).toEqual([{ bucket: "2027-01-01", amountCents: 200 }, { bucket: "2027-01-02", amountCents: 100 }]);
});

test("30 días compara dos ventanas completas cuando cambia el mes", () => {
  const result = cashComparison([
    { day: "2026-12-16", amountCents: 1000 }, { day: "2026-12-17", amountCents: 2000 },
    { day: "2027-01-14", amountCents: 1000 }, { day: "2027-01-15", amountCents: 3000 },
  ], "30d", "2027-01-15");
  expect(result.periodDelta).toEqual({ currentCents: 6000, previousCents: 1000, deltaCents: 5000, deltaPercent: 500 });
  expect(result.projectedCents).toBe(8267);
});

test("criterio auditado: tolerancia de S/ 5.00 y motivo al excederla", () => {
  expect(CASH_TOLERANCE_CENTS).toBe(500);
  expect(differenceLabel(0)).toBe("Cuadrada");
  for (const diff of [500, -500]) {
    expect(differenceLabel(diff)).toBe("Dentro de tolerancia");
    expect(requiresDifferenceReason(diff)).toBe(false);
  }
  expect(differenceLabel(501)).toBe("Sobrante");
  expect(differenceLabel(-501)).toBe("Faltante");
  expect(requiresDifferenceReason(501)).toBe(true);
  expect(requiresDifferenceReason(-501)).toBe(true);
});
