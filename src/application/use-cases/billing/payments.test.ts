import { expect, test } from "vitest";
import { prepareServicePayments } from "./payments";
import { calculateCompensation } from "@/core/compensation";

const actor = { staffId: "staff", role: "STAFF" as const, tokenVersion: 1 };
const appointment = { barberId: "staff", status: "COMPLETED", needsServiceAssignment: false, isServicePendingDefinition: false, voidedAt: null };
const service = { serviceId: "service", name: "Servicio real", priceCents: 3217, countsForGoal: true };
const now = new Date("2026-12-28T12:00:00Z");

test("autocierre pendiente no se puede cobrar; una vez asignado usa el precio real reservado", () => {
  expect(() => prepareServicePayments(actor, { ...appointment, needsServiceAssignment: true }, [service], now)).toThrow(expect.objectContaining({ status: 409 }));
  expect(prepareServicePayments(actor, appointment, [service], now)[0]).toMatchObject({
    amountCents: 3217, serviceNameSnapshot: service.name, countsForGoalSnapshot: true, validationStatus: "PENDING_VALIDATION",
  });
});

test("OWNER verifica; STAFF de otro profesional no cobra", () => {
  const owner = { ...actor, role: "OWNER" as const };
  expect(prepareServicePayments(owner, appointment, [service], now)[0]).toMatchObject({ validationStatus: "VERIFIED", validatedByStaffId: owner.staffId, validatedAt: now });
  expect(() => prepareServicePayments(actor, { ...appointment, barberId: "other" }, [service], now)).toThrow(expect.objectContaining({ status: 403 }));
});

test("el cobro pendiente queda fuera del cálculo", () => {
  const [payment] = prepareServicePayments(actor, appointment, [service], now);
  const result = calculateCompensation({
    schemeType: "PERCENTAGE_ONLY", baseAmountCents: 0, goalMetric: "CONCILED_REVENUE", goalBonusMode: "NONE",
    goalTiers: [], serviceCommissionPct: 50, productCommissionPct: 0,
  }, [{ ...payment, id: "payment", kind: "SERVICE", shortDurationPending: false }]);
  expect(result).toMatchObject({ totalCents: 0, conciledRevenueCents: 0, qualifyingServicesCount: 0 });
});

test("editar nombre, precio o meta y archivar el catálogo no altera snapshots cobrados", () => {
  const original = { ...service };
  const [payment] = prepareServicePayments(actor, appointment, [original], now);
  const changed = { ...original, name: "Renombrado", priceCents: 5000, countsForGoal: false, active: false, deletedAt: now };
  const [later] = prepareServicePayments(actor, appointment, [{ ...original, countsForGoal: changed.countsForGoal }], now);
  expect(payment).toMatchObject({ serviceNameSnapshot: "Servicio real", amountCents: 3217, countsForGoalSnapshot: true });
  expect(later).toMatchObject({ serviceNameSnapshot: "Servicio real", amountCents: 3217, countsForGoalSnapshot: false });
});
