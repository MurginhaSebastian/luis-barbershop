import { expect, test } from "vitest";
import { consolidateCash } from "./cash";

const barber = { staffId: "barber", staffName: "Barbero", area: "BARBERIA" as const, validationStatus: "VERIFIED" as const };
const spa = { staffId: "spa", staffName: "Spa", area: "SPA" as const, validationStatus: "VERIFIED" as const };

test("una caja consolida Barbería y Spa, y solo el efectivo afecta al conteo físico", () => {
  const report = consolidateCash(1000, 100, 3500, [
    { ...barber, method: "CASH", amountCents: 1500 },
    { ...spa, method: "CASH", amountCents: 1000 },
    { ...spa, method: "YAPE", amountCents: 2000 },
    { ...barber, method: "TRANSFER", amountCents: 3000 },
    { ...spa, method: "CASH", amountCents: 200, validationStatus: "DISPUTED" },
  ]);
  expect(report).toMatchObject({
    totals: { CASH: 2500, YAPE: 2000, TRANSFER: 3000 },
    byArea: { BARBERIA: { CASH: 1500, YAPE: 0, TRANSFER: 3000 }, SPA: { CASH: 1000, YAPE: 2000, TRANSFER: 0 } },
    expectedCents: 3400, countedCents: 3500, differenceCents: 100, disputedCents: 200,
  });
  expect(report.byStaff).toHaveLength(2);
});

test("un cobro pendiente impide cerrar hasta revisarlo", () => {
  expect(() => consolidateCash(0, 0, 0, [{ ...spa, method: "CASH", amountCents: 100, validationStatus: "PENDING_VALIDATION" }]))
    .toThrow(expect.objectContaining({ status: 409 }));
});
