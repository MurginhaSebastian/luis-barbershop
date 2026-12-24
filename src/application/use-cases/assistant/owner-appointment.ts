import type { Appointment, AppointmentStatus } from "@/core/entities/appointment";
import { TimeSlot } from "@/core/entities/time-slot";

/** La propuesta conserva el estado que Luis vio al confirmar. */
export interface OwnerAppointmentSnapshot {
  id: string;
  barberId: string;
  groupId: string | null;
  status: AppointmentStatus;
  start: string;
  end: string;
}

export interface OwnerAppointmentChange {
  start: string | null;
  barberId?: string;
  reason?: string;
  groupId?: string;
}

export function ownerAppointmentSnapshot(appointment: Appointment): OwnerAppointmentSnapshot {
  return { id: appointment.id, barberId: appointment.barberId, groupId: appointment.groupId, status: appointment.status,
    start: appointment.slot.start.toISOString(), end: appointment.slot.end.toISOString() };
}

export function ownerAppointmentTargets(members: readonly OwnerAppointmentSnapshot[], change: OwnerAppointmentChange) {
  if (!change.start || members.length === 0) return [];
  const first = Math.min(...members.map((member) => Date.parse(member.start)));
  const delta = Date.parse(change.start) - first;
  return members.map((member) => ({ member, barberId: change.barberId ?? member.barberId,
    target: TimeSlot.create(new Date(Date.parse(member.start) + delta), new Date(Date.parse(member.end) + delta)) }));
}
