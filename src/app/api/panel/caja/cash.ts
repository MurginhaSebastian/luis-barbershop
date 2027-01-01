import { and, eq, gte, lte } from "drizzle-orm";
import { BillingError, type BillingCommandOf } from "@/application/use-cases/billing/contracts";
import { consolidateCash } from "@/application/use-cases/billing/cash";
import { requiresDifferenceReason } from "@/core/cash-reconciliation";
import type { StaffSession } from "@/core/entities/staff-access";
import { appointments, barbers, cashExpenses, cashSessions, ownerAlertReviews, servicePayments } from "@/infrastructure/db/schema";
import { audit, openCashSession, type BillingTransaction } from "./db";

export async function openCash(tx: BillingTransaction, actor: StaffSession, command: BillingCommandOf<"open">, now: Date) {
  const [existing] = await tx.select({ id: cashSessions.id }).from(cashSessions).where(eq(cashSessions.status, "OPEN"));
  if (existing) throw new BillingError(409, "Ya hay una caja abierta.");
  const [session] = await tx.insert(cashSessions).values({
    openedByStaffId: actor.staffId, openingAmountCents: command.openingCents,
    expectedAmountCents: command.openingCents, openedAt: now,
  }).returning();
  await audit(tx, actor, "CASH_OPENED", "cash_session", session.id, null, session);
  return session;
}

const DUPLICATE_EXPENSE_WINDOW_MS = 10_000;
const normalizeExpenseReason = (reason: string) => reason.trim().replace(/\s+/gu, " ");

export async function expense(tx: BillingTransaction, actor: StaffSession, command: BillingCommandOf<"expense">, now: Date) {
  // openCashSession bloquea la fila OPEN con FOR UPDATE durante esta transacción.
  const session = await openCashSession(tx);
  const description = normalizeExpenseReason(command.reason);
  const recent = await tx.select({ description: cashExpenses.description }).from(cashExpenses).where(and(
    eq(cashExpenses.cashSessionId, session.id),
    eq(cashExpenses.amountCents, command.expenseCents),
    eq(cashExpenses.createdByStaffId, actor.staffId),
    gte(cashExpenses.createdAt, new Date(now.getTime() - DUPLICATE_EXPENSE_WINDOW_MS)),
    lte(cashExpenses.createdAt, now),
  ));
  if (recent.some(item => normalizeExpenseReason(item.description) === description)) {
    throw new BillingError(409, "Este egreso ya fue registrado recientemente.");
  }
  const [created] = await tx.insert(cashExpenses).values({
    cashSessionId: session.id, amountCents: command.expenseCents, description,
    createdByStaffId: actor.staffId, createdAt: now,
  }).returning();
  await audit(tx, actor, "CASH_EXPENSE", "cash_expense", created.id, null, created);
  return created;
}

export async function validatePayment(tx: BillingTransaction, actor: StaffSession, command: BillingCommandOf<"validate">, now: Date) {
  if (actor.role !== "OWNER") throw new BillingError(403, "Solo OWNER puede revisar cobros.");
  const [payment] = await tx.select().from(servicePayments).where(eq(servicePayments.id, command.paymentId)).for("update");
  if (!payment) throw new BillingError(404, "Cobro inexistente.");
  if (command.decision === "approve") {
    const session = await openCashSession(tx);
    if (payment.cashSessionId !== session.id || payment.validationStatus !== "PENDING_VALIDATION") {
      throw new BillingError(409, "El cobro ya fue revisado o pertenece a otra caja.");
    }
  } else if (payment.validationStatus === "DISPUTED") {
    throw new BillingError(409, "El cobro ya está disputado.");
  }
  if (command.decision === "dispute" && !command.reason) throw new BillingError(400, "Indica el motivo de la disputa.");
  const [updated] = await tx.update(servicePayments).set({
    validationStatus: command.decision === "approve" ? "VERIFIED" : "DISPUTED",
    validatedByStaffId: actor.staffId, validatedAt: now,
  }).where(eq(servicePayments.id, payment.id)).returning();
  await audit(tx, actor, "PAYMENT_VALIDATED", "service_payment", payment.id,
    { status: payment.validationStatus }, { status: updated.validationStatus, reason: command.reason ?? null });
  return updated;
}

export async function reviewShortDuration(tx: BillingTransaction, actor: StaffSession, command: BillingCommandOf<"reviewShortDuration">, now: Date) {
  const [appointment] = await tx.select().from(appointments).where(eq(appointments.id, command.appointmentId)).for("update");
  if (!appointment) throw new BillingError(404, "Turno inexistente.");
  if (!appointment.shortDurationFlag || !appointment.completedAt) throw new BillingError(409, "El turno no tiene una alerta de duración.");
  if (appointment.completedAt.getTime() !== new Date(command.eventAt).getTime()) throw new BillingError(409, "La alerta cambió; vuelve a cargarla.");
  // Identidad del evento igual a owner-alert-repository (precisión de milisegundos).
  const inserted = await tx.insert(ownerAlertReviews).values({
    kind: "short-cut", subjectId: appointment.id, eventAt: appointment.completedAt,
    reviewedByStaffId: actor.staffId, reviewedAt: now,
  }).onConflictDoNothing().returning();
  if (inserted.length) await audit(tx, actor, "SHORT_DURATION_REVIEWED", "appointment", appointment.id, null, { eventAt: appointment.completedAt });
  return { ok: true };
}

export async function closeCash(tx: BillingTransaction, actor: StaffSession, command: BillingCommandOf<"close">, now: Date) {
  const session = await openCashSession(tx);
  const payments = await tx.select({
    amountCents: servicePayments.amountCents, method: servicePayments.method, validationStatus: servicePayments.validationStatus,
    staffId: appointments.barberId, staffName: barbers.name, turnArea: appointments.turnArea, staffArea: barbers.area,
  }).from(servicePayments).innerJoin(appointments, eq(appointments.id, servicePayments.appointmentId))
    .innerJoin(barbers, eq(barbers.id, appointments.barberId)).where(eq(servicePayments.cashSessionId, session.id));
  const expenses = await tx.select({ amount: cashExpenses.amountCents }).from(cashExpenses).where(eq(cashExpenses.cashSessionId, session.id));
  const report = consolidateCash(session.openingAmountCents, expenses.reduce((sum, item) => sum + item.amount, 0), command.countedCents,
    payments.map(payment => ({ ...payment, area: payment.turnArea ?? payment.staffArea })));
  const differenceReason = command.differenceReason?.trim();
  if (requiresDifferenceReason(report.differenceCents) && !differenceReason) throw new BillingError(400, "Indica el motivo del descuadre antes de cerrar.");
  const [closed] = await tx.update(cashSessions).set({
    status: "CLOSED", expectedAmountCents: report.expectedCents, countedAmountCents: report.countedCents,
    closedAt: now, closedByStaffId: actor.staffId,
  }).where(and(eq(cashSessions.id, session.id), eq(cashSessions.status, "OPEN"))).returning();
  await audit(tx, actor, "CASH_CLOSED", "cash_session", session.id, { status: session.status }, { ...report, closedAt: now, ...(differenceReason && { differenceReason }) });
  return { session: closed, report };
}
