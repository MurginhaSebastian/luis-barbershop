import { expect, test } from "vitest";
import { staffGoalPeriod, staffGoalProgress } from "./staff-goal-progress";

const now = new Date("2026-12-28T05:00:00Z");
const rule = {
  schemeType: "FIXED_PLUS_GOAL_BONUS" as const, goalMetric: "CONCILED_REVENUE" as const,
  goalTiers: [{ threshold: 10000 }, { threshold: 5000 }],
  showGoalProgressToStaff: true, payPeriod: "MONTHLY", effectiveFrom: "2026-12-01", effectiveTo: null,
};
const payment = { amountCents: 3000, validationStatus: "VERIFIED" as const, countsForGoalSnapshot: true, shortDurationPending: false };

test("la privacidad es opt-in y la meta de ingresos solo devuelve porcentaje y conteo pendiente", () => {
  const payments = [payment, { ...payment, validationStatus: "PENDING_VALIDATION" as const }, { ...payment, validationStatus: "DISPUTED" as const }, { ...payment, shortDurationPending: true }, { ...payment, voided: true }];
  expect(staffGoalProgress(null, now, payments)).toBeNull();
  expect(staffGoalProgress({ ...rule, showGoalProgressToStaff: false }, now, payments)).toBeNull();
  expect(staffGoalProgress({ ...rule, effectiveTo: "2026-12-28" }, now, payments)).toBeNull();
  expect(staffGoalProgress({ ...rule, goalTiers: [] }, now, payments)).toBeNull();
  expect(staffGoalProgress({ ...rule, schemeType: "FIXED_ONLY" }, now, payments)).toBeNull();
  expect(staffGoalProgress(rule, now, payments)).toEqual({
    mode: "PERCENT_ONLY", periodLabel: "Este mes", progressPct: 60, goalReached: false, pendingCount: 1,
  });
  expect(staffGoalProgress(rule, now, [{ ...payment, amountCents: 9999 }])).toMatchObject({ progressPct: 99, goalReached: false });
  expect(staffGoalProgress(rule, now, [{ ...payment, amountCents: 10001 }])).toMatchObject({ progressPct: 100, goalReached: true });
});

test("los servicios elegibles se cuentan por snapshot aunque el catálogo cambie", () => {
  const countRule = { ...rule, goalMetric: "QUALIFYING_SERVICES_COUNT" as const, goalTiers: [{ threshold: 2 }] };
  const rows = [payment, { ...payment, countsForGoalSnapshot: false }, { ...payment, shortDurationPending: true }, { ...payment, validationStatus: "PENDING_VALIDATION" as const }];
  expect(staffGoalProgress(countRule, now, rows)).toEqual({
    mode: "SERVICES_COUNT", periodLabel: "Este mes", validatedCount: 1, pendingCount: 1, targetCount: 2, progressPct: 50, goalReached: false,
  });
  expect(staffGoalProgress({ ...countRule, goalTiers: [] }, now, rows)).toMatchObject({ targetCount: null, progressPct: null, goalReached: false });
  expect(staffGoalProgress(countRule, now, [payment, payment])).toMatchObject({ validatedCount: 2, targetCount: 2, progressPct: 100, goalReached: true });
});

test("los periodos utilizan medianoche de Lima, inicio de semana lunes y quincenas civiles", () => {
  const date = new Date("2026-12-28T04:59:59Z"); // domingo 27 de diciembre en Lima
  expect(staffGoalPeriod({ ...rule, payPeriod: "DAILY" }, date)).toMatchObject({
    start: new Date("2026-12-27T05:00:00Z"), end: new Date("2026-12-28T05:00:00Z"), periodLabel: "Hoy",
  });
  expect(staffGoalPeriod({ ...rule, payPeriod: "WEEKLY" }, date)).toMatchObject({
    start: new Date("2026-12-21T05:00:00Z"), end: new Date("2026-12-28T05:00:00Z"),
  });
  expect(staffGoalPeriod({ ...rule, payPeriod: "BIWEEKLY" }, now)).toMatchObject({
    start: new Date("2026-12-16T05:00:00Z"), end: new Date("2027-01-01T05:00:00Z"),
  });
  expect(staffGoalPeriod({ ...rule, effectiveFrom: "2026-12-26", effectiveTo: "2026-12-30" }, now)).toMatchObject({
    start: new Date("2026-12-26T05:00:00Z"), end: new Date("2026-12-30T05:00:00Z"),
  });
  expect(staffGoalPeriod({ ...rule, payPeriod: "DESCONOCIDO" }, now)).toBeNull();
});
