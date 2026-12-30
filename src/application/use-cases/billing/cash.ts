import { BillingError } from "./contracts";
import type { StaffArea } from "@/core/entities/staff-access";
import type { PAYMENT_METHODS, VALIDATION_STATUSES } from "@/core/compensation";

type Method = typeof PAYMENT_METHODS[number];
type Status = typeof VALIDATION_STATUSES[number];

interface CashPayment {
  amountCents: number;
  method: Method;
  validationStatus: Status;
  staffId: string;
  staffName: string;
  area: StaffArea;
}

export function consolidateCash(openingCents: number, expensesCents: number, countedCents: number, payments: readonly CashPayment[]) {
  const totals = { YAPE: 0, TRANSFER: 0, CASH: 0 };
  const byArea: Record<StaffArea, typeof totals> = {
    BARBERIA: { YAPE: 0, TRANSFER: 0, CASH: 0 },
    SPA: { YAPE: 0, TRANSFER: 0, CASH: 0 },
  };
  const staff = new Map<string, { staffId: string; staffName: string; area: StaffArea; totals: typeof totals }>();
  let disputedCents = 0;
  for (const payment of payments) {
    if (payment.validationStatus === "PENDING_VALIDATION") throw new BillingError(409, "Valida o disputa los cobros pendientes antes del cierre.");
    if (payment.validationStatus === "DISPUTED") {
      disputedCents += payment.amountCents;
      continue;
    }
    totals[payment.method] += payment.amountCents;
    byArea[payment.area][payment.method] += payment.amountCents;
    const key = payment.staffId + ":" + payment.area;
    let detail = staff.get(key);
    if (!detail) {
      detail = { staffId: payment.staffId, staffName: payment.staffName, area: payment.area, totals: { YAPE: 0, TRANSFER: 0, CASH: 0 } };
      staff.set(key, detail);
    }
    detail.totals[payment.method] += payment.amountCents;
  }
  const expectedCents = openingCents + totals.CASH - expensesCents;
  const differenceCents = countedCents - expectedCents;
  if (Math.abs(expectedCents) > 2147483647 || Math.abs(differenceCents) > 2147483647) throw new BillingError(409, "Importe fuera del rango de caja.");
  return { openingCents, expensesCents, totals, byArea, byStaff: [...staff.values()], disputedCents, expectedCents, countedCents, differenceCents };
}
