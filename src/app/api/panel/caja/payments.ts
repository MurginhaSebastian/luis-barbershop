import { eq } from "drizzle-orm";
import { BillingError, type BillingCommandOf } from "@/application/use-cases/billing/contracts";
import { prepareServicePayments } from "@/application/use-cases/billing/payments";
import type { StaffSession } from "@/core/entities/staff-access";
import { appointments, appointmentServices, servicePayments, services } from "@/infrastructure/db/schema";
import { audit, openCashSession, type BillingTransaction } from "./db";

export async function collect(tx: BillingTransaction, actor: StaffSession, command: BillingCommandOf<"collect">, now: Date) {
  const session = await openCashSession(tx);
  const [appointment] = await tx.select().from(appointments).where(eq(appointments.id, command.appointmentId)).for("update");
  if (!appointment) throw new BillingError(404, "Turno inexistente.");
  if (actor.role !== "OWNER" && appointment.barberId !== actor.staffId) throw new BillingError(403, "Turno de otro profesional.");
  const lines = await tx.select({
    serviceId: appointmentServices.serviceId, name: appointmentServices.name,
    priceCents: appointmentServices.priceCents, countsForGoal: services.countsForGoal,
  }).from(appointmentServices).innerJoin(services, eq(services.id, appointmentServices.serviceId))
    .where(eq(appointmentServices.appointmentId, appointment.id)).orderBy(appointmentServices.position).for("share");
  const plan = prepareServicePayments(actor, appointment, lines, now);
  const existing = await tx.select({ id: servicePayments.id }).from(servicePayments).where(eq(servicePayments.appointmentId, appointment.id)).limit(1);
  if (existing.length) throw new BillingError(409, "El turno ya tiene cobros registrados.");
  const payments = await tx.insert(servicePayments).values(plan.map(item => ({
    ...item, appointmentId: appointment.id, method: command.method, cashSessionId: session.id, createdAt: now,
  }))).returning();
  for (const payment of payments) await audit(tx, actor, "PAYMENT_COLLECTED", "service_payment", payment.id, null, payment);
  return payments;
}

export async function requestCorrection(tx: BillingTransaction, actor: StaffSession, command: BillingCommandOf<"requestCorrection">) {
  const [payment] = await tx.select().from(servicePayments).where(eq(servicePayments.id, command.paymentId)).for("share");
  if (!payment) throw new BillingError(404, "Cobro inexistente.");
  if (actor.role !== "OWNER" && payment.collectedByStaffId !== actor.staffId) throw new BillingError(403, "Cobro de otro profesional.");
  await audit(tx, actor, "PAYMENT_CORRECTION_REQUESTED", "service_payment", payment.id, null, { reason: command.reason });
  return { ok: true };
}
