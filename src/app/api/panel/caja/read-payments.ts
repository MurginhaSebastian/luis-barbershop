import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { BillingError } from "@/application/use-cases/billing/contracts";
import { prepareServicePayments } from "@/application/use-cases/billing/payments";
import type { OwnPayment, PaymentQuote, UnpaidTurn } from "@/application/use-cases/billing/read-models";
import { isPublicService } from "@/core/entities/catalog";
import type { StaffSession } from "@/core/entities/staff-access";
import type { Db } from "@/infrastructure/db/client";
import { appointments, appointmentServices, barbers, servicePayments, services } from "@/infrastructure/db/schema";

export async function readPaymentQuote(db: Db, actor: StaffSession, appointmentId: string): Promise<PaymentQuote> {
  const [appointment] = await db.select({
    barberId: appointments.barberId, status: appointments.status, needsServiceAssignment: appointments.needsServiceAssignment,
    isServicePendingDefinition: appointments.isServicePendingDefinition, voidedAt: appointments.voidedAt,
  }).from(appointments).where(eq(appointments.id, appointmentId));
  if (!appointment) throw new BillingError(404, "Turno inexistente.");
  if (actor.role !== "OWNER" && appointment.barberId !== actor.staffId) throw new BillingError(403, "Turno de otro profesional.");
  const [lines, paid] = await Promise.all([
    db.select({ serviceId: appointmentServices.serviceId, name: appointmentServices.name, priceCents: appointmentServices.priceCents, countsForGoal: services.countsForGoal })
      .from(appointmentServices).innerJoin(services, eq(services.id, appointmentServices.serviceId))
      .where(eq(appointmentServices.appointmentId, appointmentId)).orderBy(appointmentServices.position),
    db.select({ id: servicePayments.id }).from(servicePayments).where(eq(servicePayments.appointmentId, appointmentId)).limit(1),
  ]);
  if (paid.length) throw new BillingError(409, "El turno ya tiene un cobro registrado.");
  const plan = prepareServicePayments(actor, appointment, lines, new Date());
  return { lines: plan.map(item => ({ name: item.serviceNameSnapshot, amountCents: item.amountCents })), totalCents: plan.reduce((sum, item) => sum + item.amountCents, 0) };
}

export async function listUnpaidTurns(db: Db, actor: StaffSession): Promise<UnpaidTurn[]> {
  const rows = await db.select({
    appointmentId: appointments.id, customerName: appointments.customerName, staffName: barbers.name,
    serviceId: appointmentServices.serviceId, serviceName: appointmentServices.name, amountCents: appointmentServices.priceCents,
  }).from(appointments).innerJoin(appointmentServices, eq(appointmentServices.appointmentId, appointments.id))
    .innerJoin(barbers, eq(barbers.id, appointments.barberId))
    .leftJoin(servicePayments, eq(servicePayments.appointmentId, appointments.id))
    .where(and(eq(appointments.status, "COMPLETED"), isNotNull(appointments.completedAt),
      eq(appointments.needsServiceAssignment, false), eq(appointments.isServicePendingDefinition, false),
      isNull(appointments.voidedAt), isNull(servicePayments.id),
      actor.role === "STAFF" ? eq(appointments.barberId, actor.staffId) : undefined))
    .orderBy(desc(appointments.completedAt), appointmentServices.position);
  const grouped = new Map<string, typeof rows>();
  for (const row of rows) {
    const lines = grouped.get(row.appointmentId) ?? [];
    lines.push(row);
    grouped.set(row.appointmentId, lines);
  }
  return [...grouped.values()].filter(lines => lines.every(line => isPublicService({ id: line.serviceId, name: line.serviceName })))
    .map(lines => ({
      appointmentId: lines[0].appointmentId, customerName: lines[0].customerName, staffName: lines[0].staffName,
      serviceNames: lines.map(line => line.serviceName), totalCents: lines.reduce((sum, item) => sum + item.amountCents, 0),
    }));
}

export async function listOwnPayments(db: Db, actor: StaffSession): Promise<OwnPayment[]> {
  return db.select({
    id: servicePayments.id, serviceNameSnapshot: servicePayments.serviceNameSnapshot, amountCents: servicePayments.amountCents,
    method: servicePayments.method, validationStatus: servicePayments.validationStatus,
  }).from(servicePayments).innerJoin(appointments, eq(appointments.id, servicePayments.appointmentId))
    .where(and(eq(servicePayments.collectedByStaffId, actor.staffId), eq(appointments.barberId, actor.staffId)))
    .orderBy(desc(servicePayments.createdAt)).limit(50);
}
