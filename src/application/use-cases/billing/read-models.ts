import type { PAYMENT_METHODS, VALIDATION_STATUSES } from "@/core/compensation";

export interface PaymentQuote {
  lines: { name: string; amountCents: number }[];
  totalCents: number;
}
export interface UnpaidTurn {
  appointmentId: string;
  customerName: string;
  staffName: string;
  serviceNames: string[];
  totalCents: number;
}
export interface OwnPayment {
  id: string;
  serviceNameSnapshot: string;
  amountCents: number;
  method: typeof PAYMENT_METHODS[number];
  validationStatus: typeof VALIDATION_STATUSES[number];
}
