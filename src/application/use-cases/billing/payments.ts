import { isPublicService } from "@/core/entities/catalog";
import type { StaffSession } from "@/core/entities/staff-access";
import { BillingError } from "./contracts";

interface AppointmentForPayment {
  barberId: string;
  status: string;
  needsServiceAssignment: boolean;
  isServicePendingDefinition: boolean;
  voidedAt: Date | null;
}

interface ServiceLine {
  serviceId: string;
  name: string;
  priceCents: number;
  countsForGoal: boolean;
}

export function prepareServicePayments(actor: StaffSession, appointment: AppointmentForPayment, lines: readonly ServiceLine[], now: Date) {
  if (actor.role !== "OWNER" && actor.staffId !== appointment.barberId) throw new BillingError(403, "Turno de otro profesional.");
  if (appointment.status !== "COMPLETED" || appointment.voidedAt || appointment.needsServiceAssignment || appointment.isServicePendingDefinition ||
      !lines.length || lines.some(line => !isPublicService({ id: line.serviceId, name: line.name }))) {
    throw new BillingError(409, "El turno debe estar finalizado y tener servicios reales asignados.");
  }
  return lines.map(line => ({
    serviceId: line.serviceId,
    serviceNameSnapshot: line.name,
    amountCents: line.priceCents,
    countsForGoalSnapshot: line.countsForGoal,
    collectedByStaffId: actor.staffId,
    validationStatus: actor.role === "OWNER" ? "VERIFIED" as const : "PENDING_VALIDATION" as const,
    validatedByStaffId: actor.role === "OWNER" ? actor.staffId : null,
    validatedAt: actor.role === "OWNER" ? now : null,
  }));
}
