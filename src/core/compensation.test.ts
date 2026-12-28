import { describe, expect, test } from "vitest";
import { calculateCompensation, goalTiersSchema, type CompensationPayment, type CompensationRule } from "./compensation";

const rule: CompensationRule = {
  schemeType: "FIXED_ONLY",
  baseAmountCents: 1000,
  goalMetric: "QUALIFYING_SERVICES_COUNT",
  goalBonusMode: "NONE",
  goalTiers: [],
  serviceCommissionPct: 12.5,
  productCommissionPct: 10,
};

const payment = (id: string, overrides: Partial<CompensationPayment> = {}): CompensationPayment => ({
  id,
  kind: "SERVICE",
  amountCents: 1001,
  validationStatus: "VERIFIED",
  countsForGoalSnapshot: true,
  shortDurationPending: false,
  ...overrides,
});

describe("compensaciones", () => {
  test("fijo", () => {
    expect(calculateCompensation(rule, [payment("a")]).totalCents).toBe(1000);
  });

  test("fijo más bono por el mayor tramo alcanzado", () => {
    const bonusRule: CompensationRule = {
      ...rule, schemeType: "FIXED_PLUS_GOAL_BONUS", goalBonusMode: "TIER_FIXED_BONUS",
      goalTiers: [{ threshold: 1, bonusAmountCents: 200 }, { threshold: 2, bonusAmountCents: 400 }],
    };
    expect(calculateCompensation(bonusRule, [payment("a"), payment("b")]).totalCents).toBe(1400);
  });

  test("fijo más porcentaje, redondeo exacto al céntimo", () => {
    expect(calculateCompensation({ ...rule, schemeType: "FIXED_PLUS_PERCENTAGE" }, [
      payment("a", { amountCents: 1004 }), payment("b", { kind: "PRODUCT", amountCents: 105 }),
    ])).toMatchObject({ commissionCents: 137, totalCents: 1137 });
  });

  test("solo porcentaje con piso", () => {
    const commissionRule: CompensationRule = { ...rule, schemeType: "PERCENTAGE_ONLY" };
    expect(calculateCompensation(commissionRule, [payment("a")]).totalCents).toBe(1000);
    expect(calculateCompensation(commissionRule, [payment("a", { amountCents: 20000 })]).totalCents).toBe(2500);
  });

  test("alquiler fijo", () => {
    expect(calculateCompensation({ ...rule, schemeType: "CHAIR_OR_ROOM_RENT" }, [payment("a")]))
      .toMatchObject({ totalCents: 1000, rentCents: 1000, commissionCents: 0 });
  });

  test("pendiente, disputado, corte corto pendiente y anulado se excluyen; snapshot no calificante conserva ingreso", () => {
    const result = calculateCompensation(rule, [
      payment("a"), payment("b", { validationStatus: "PENDING_VALIDATION" }),
      payment("c", { validationStatus: "DISPUTED" }), payment("d", { shortDurationPending: true }),
      payment("e", { voided: true }), payment("f", { countsForGoalSnapshot: false }),
      payment("g", { kind: "PRODUCT" }),
    ]);
    expect(result).toMatchObject({ qualifyingServicesCount: 1, conciledRevenueCents: 3003, goalProgress: 1 });
  });

  test("rechaza cobros duplicados y cantidades fraccionarias", () => {
    expect(() => calculateCompensation(rule, [payment("a"), payment("a")])).toThrow("Cobro duplicado");
    expect(() => calculateCompensation(rule, [payment("a", { amountCents: 1.5 })])).toThrow();
  });

  test("bono por unidad extra, con retroactividad configurable", () => {
    const bonusRule: CompensationRule = {
      ...rule, schemeType: "FIXED_PLUS_GOAL_BONUS", goalBonusMode: "PER_EXTRA_UNIT",
      goalTiers: [{ threshold: 1, bonusAmountCents: 100 }],
    };
    const payments = [payment("a"), payment("b")];
    expect(calculateCompensation(bonusRule, payments).bonusCents).toBe(100);
    expect(calculateCompensation({ ...bonusRule, applyRetroactive: true }, payments).bonusCents).toBe(200);
  });

  test("porcentaje sobre excedente conciliado", () => {
    const bonusRule: CompensationRule = {
      ...rule, schemeType: "FIXED_PLUS_GOAL_BONUS", goalMetric: "CONCILED_REVENUE",
      goalBonusMode: "PERCENT_ON_EXCESS", goalTiers: [{ threshold: 500, percent: 12.5 }],
    };
    expect(calculateCompensation(bonusRule, [payment("a", { amountCents: 1004 })]).bonusCents).toBe(63);
  });

  test("Zod rechaza tramos duplicados y porcentajes con precisión excesiva", () => {
    expect(goalTiersSchema.safeParse([{ threshold: 1 }, { threshold: 1 }]).success).toBe(false);
    expect(goalTiersSchema.safeParse([{ threshold: 1, percent: 12.345 }]).success).toBe(false);
  });
});
