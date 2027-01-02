import { expect, it } from "vitest";
import { cashExportCsv, monthRange } from "./cash-export";

it("delimita diciembre en Lima sin incluir la medianoche de enero", () => {
  expect(monthRange("2026-12")).toEqual({
    start: new Date("2026-12-01T05:00Z"), end: new Date("2027-01-01T05:00Z"),
  });
});

it("mantiene snapshots, escapa fórmulas y separa los disputados del total", () => {
  const createdAt = new Date("2027-01-01T04:30Z");
  const payment = { createdAt, appointmentId: "a", staffId: "b", staffName: "Ana", area: "SPA",
    serviceNameSnapshot: 'Color, "A"', method: "YAPE", amountCents: 1234 } as const;
  const csv = cashExportCsv("2026-12", {
    payments: [{ ...payment, validationStatus: "VERIFIED" }, { ...payment, validationStatus: "DISPUTED" }],
    expenses: [{ createdAt, staffName: "Ana", description: "=1+1", amountCents: 90 }],
    closures: [{ closedAt: createdAt, totalValidatedCents: 1234, expectedAmountCents: 500, countedAmountCents: 399, differenceCents: -101 }],
  });
  expect(csv).toContain('"Total validado",12.34');
  expect(csv).toContain('"Spa",12.34');
  expect(csv).toContain('"Color, ""A"""');
  expect(csv).toContain("23:30");
  expect(csv).toContain("Disputado");
  expect(csv).toContain("'=1+1");
  expect(csv).toContain("12.34,5.00,3.99,-1.01");
});
