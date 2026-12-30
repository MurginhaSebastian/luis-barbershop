import { z } from "zod";
import { PAYMENT_METHODS } from "@/core/compensation";
import { compensationRuleSchema } from "./rule-schema";
import type { StaffSession } from "@/core/entities/staff-access";

const id = z.uuid();
const cents = z.number().int().min(0).max(2147483647);
const reason = z.string().trim().min(1).max(500);

export const billingCommand = z.discriminatedUnion("type", [
  z.object({ type: z.literal("collect"), appointmentId: id, method: z.enum(PAYMENT_METHODS) }).strict(),
  z.object({ type: z.literal("requestCorrection"), paymentId: id, reason }).strict(),
  z.object({ type: z.literal("setCountsForGoal"), serviceId: id, countsForGoal: z.boolean() }).strict(),
  z.object({ type: z.literal("open"), openingCents: cents }).strict(),
  z.object({ type: z.literal("expense"), expenseCents: cents.min(1), reason }).strict(),
  z.object({ type: z.literal("validate"), paymentId: id, decision: z.enum(["approve", "dispute"]), reason: reason.optional() }).strict(),
  z.object({ type: z.literal("reviewShortDuration"), appointmentId: id, eventAt: z.iso.datetime({ offset: true }) }).strict(),
  z.object({ type: z.literal("close"), countedCents: cents, differenceReason: z.string().trim().min(1).max(200).optional() }).strict(),
  z.object({
    type: z.literal("replaceRule"), staffId: id, effectiveFrom: z.iso.date(),
    payPeriod: z.string().trim().min(1).max(50), rule: compensationRuleSchema.strict(),
    showGoalProgressToStaff: z.boolean().default(false), notes: reason.optional(), pin: z.string().regex(/^\d{6}$/u),
  }).strict(),
]);
export type BillingCommand = z.infer<typeof billingCommand>;
export type BillingCommandOf<T extends BillingCommand["type"]> = Extract<BillingCommand, { type: T }>;

export class BillingError extends Error {
  constructor(readonly status: 400 | 401 | 403 | 404 | 409 | 429 | 503, message: string) { super(message); }
}

export function authorizeBilling(actor: StaffSession | null, command: BillingCommand): asserts actor is StaffSession {
  if (!actor) throw new BillingError(401, "Sesión requerida.");
  if (actor.role !== "OWNER" && command.type !== "collect" && command.type !== "requestCorrection") {
    throw new BillingError(403, "Solo OWNER puede realizar esta operación.");
  }
}
