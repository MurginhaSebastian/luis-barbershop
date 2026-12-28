import { describe, expect, test } from "vitest";
import { authorizeBilling, billingCommand } from "./contracts";

const id = "00000000-0000-4000-8000-000000000001";
const staff = { staffId: id, role: "STAFF" as const, tokenVersion: 1 };

describe("contratos de caja", () => {
  test.each(["amountCents", "validationStatus", "role"])("rechaza campo controlado por servidor %s", field => {
    expect(billingCommand.safeParse({ type: "collect", appointmentId: id, method: "CASH", [field]: 1 }).success).toBe(false);
  });
  test("STAFF solo cobra o solicita corrección", () => {
    expect(() => authorizeBilling(staff, { type: "open", openingCents: 0 })).toThrow(expect.objectContaining({ status: 403 }));
    expect(() => authorizeBilling(staff, { type: "collect", appointmentId: id, method: "CASH" })).not.toThrow();
    expect(() => authorizeBilling(staff, { type: "requestCorrection", paymentId: id, reason: "Revisar" })).not.toThrow();
  });
});
