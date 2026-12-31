import type { BillingCommand } from "@/application/use-cases/billing/contracts";
import type { consolidateCash } from "@/application/use-cases/billing/cash";
import type { CompensationRule, PAYMENT_METHODS } from "@/core/compensation";
import type { StaffArea } from "@/core/entities/staff-access";

export type PaymentMethod = typeof PAYMENT_METHODS[number];
export const methodLabels: Record<PaymentMethod, string> = {
  YAPE: "Yape a nombre de Luis",
  TRANSFER: "Transferencia",
  CASH: "Efectivo junto a caja",
};

export interface PayRule {
  id: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  payPeriod: string;
  rule: CompensationRule;
  showGoalProgressToStaff: boolean;
  notes: string | null;
}
export interface PayProfessional {
  id: string;
  name: string;
  area: StaffArea;
  rules: PayRule[];
}
export interface PendingPayment {
  id: string;
  serviceNameSnapshot: string;
  amountCents: number;
  method: PaymentMethod;
  staffName: string;
  area: StaffArea;
}
export type DisputablePayment = PendingPayment & { createdAt: string };

export interface CashView {
  id: string;
  status: "OPEN" | "CLOSED";
  openedAt: string;
  closedAt: string | null;
  report: ReturnType<typeof consolidateCash>;
  pending: PendingPayment[];
  expenses: { id: string; amountCents: number; description: string; staffName: string; createdAt: string }[];
}
export interface ShortReview {
  appointmentId: string;
  eventAt: string;
  professional: string;
  client: string;
}

export function shortReviewTitle(review: Pick<ShortReview, "professional" | "client">): string {
  return (review.professional?.trim() || "Profesional") + " · " + (review.client?.trim() || "Sin cliente");
}

export interface CashInconsistencies {
  pending: number;
  disputed: number;
  durationAlerts: number;
  withoutService: number;
}

/** Convierte soles escritos por OWNER a céntimos enteros, sin redondear entrada inválida. */
export function moneyToCents(raw: string): number {
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(raw.trim())) throw new Error("Escribe un importe válido en soles.");
  const [soles, cents = ""] = raw.trim().replace(",", ".").split(".");
  const total = Number(soles) * 100 + Number(cents.padEnd(2, "0"));
  if (!Number.isSafeInteger(total) || total > 2147483647) throw new Error("Importe fuera de rango.");
  return total;
}

export async function sendBilling(command: BillingCommand): Promise<void> {
  const response = await fetch("/api/panel/caja", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(result?.error ?? "No se pudo completar la operación.");
  }
}
