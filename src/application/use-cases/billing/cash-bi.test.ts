import { expect, test } from "vitest";
import { cashAnalytics, cashPeriodDays, parseCashPeriod, type BiPayment } from "./cash-bi";

const payment = (overrides: Partial<BiPayment> = {}): BiPayment => ({
  appointmentId: "turno-1", staffId: "staff-1", staffName: "Profesional A", area: "BARBERIA",
  serviceNameSnapshot: "Nombre histórico", amountCents: 1001, method: "CASH",
  validationStatus: "VERIFIED", createdAt: new Date("2026-12-28T04:59:00Z"), ...overrides,
});

test("solo los cobros verificados alimentan los ingresos, áreas, ticket y rankings", () => {
  const summary = cashAnalytics([
    payment(), payment({ amountCents: 501, method: "TRANSFER" }),
    payment({ staffId: "staff-2", staffName: "Profesional B", area: "SPA", appointmentId: "turno-2", serviceNameSnapshot: "Servicio Spa", amountCents: 999, method: "YAPE" }),
    payment({ validationStatus: "PENDING_VALIDATION", amountCents: 333 }),
    payment({ validationStatus: "DISPUTED", amountCents: 444 }),
  ], [{ amountCents: 101, createdAt: new Date("2026-12-28T00:00:00Z") }]);
  expect(summary).toMatchObject({
    totalCents: 2501, methods: { CASH: 1001, TRANSFER: 501, YAPE: 999 },
    areas: { BARBERIA: 1502, SPA: 999 }, appointmentsCount: 2, averageTicketCents: 1251,
    pendingCount: 1, pendingCents: 333, disputedCount: 1, disputedCents: 444, expenseCents: 101,
  });
  expect(summary.services[0]).toEqual({ name: "Nombre histórico", amountCents: 1502, servicesCount: 2 });
  expect(summary.professionals[0]).toMatchObject({ staffId: "staff-1", amountCents: 1502, servicesCount: 2 });
  expect(summary.trend).toEqual([{ bucket: "2026-12-27T23:00", amountCents: 2501 }]);
});

test("los días del periodo se calculan en Lima y muestran intervalos sin cobros", () => {
  const days = cashPeriodDays("7d", "2026-12-28");
  expect(days).toHaveLength(7);
  expect(days[0]).toBe("2026-12-22");
  const summary = cashAnalytics([payment(), payment({ createdAt: new Date("2026-12-28T05:00:00Z") })], [], days);
  expect(summary.trend).toHaveLength(7);
  expect(summary.trend.at(-2)).toEqual({ bucket: "2026-12-27", amountCents: 1001 });
  expect(summary.trend.at(-1)).toEqual({ bucket: "2026-12-28", amountCents: 1001 });
  expect(summary.trend[0].amountCents).toBe(0);
  expect(cashPeriodDays("30d", "2026-12-28")).toHaveLength(30);
  expect(parseCashPeriod(["7d"])).toBe("session");
  expect(cashAnalytics([], [])).toMatchObject({ totalCents: 0, averageTicketCents: 0, trend: [] });
});
