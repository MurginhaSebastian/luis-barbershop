import type { StaffArea, StaffSession } from "@/core/entities/staff-access";
import type { AppointmentSource, AppointmentStatus } from "@/core/entities/appointment";

export type StationCommand =
  | { action: "walk-in"; staffId: string; serviceId?: string | null; customerName?: string }
  | { action: "seat"; staffId: string; appointmentId: string }
  | { action: "finish" | "define-service"; staffId: string; appointmentId: string; serviceId?: string }
  | { action: "extend"; staffId: string; appointmentId: string }
  | { action: "assign-service"; staffId: string; appointmentId: string; serviceId: string }
  | { action: "void" | "report-error"; staffId: string; appointmentId: string; reason?: string }
  | { action: "seat-queue"; staffId: string; waitingId?: string };

export type StationResult = "ok" | "forbidden" | "not-found" | "conflict" | "no-time";

export interface StationProfile {
  staffId: string;
  slug: string | null;
  name: string;
  area: StaffArea;
  allowStaffVoidActiveCut?: boolean;
  allowStaffDeleteWaiting?: boolean;
}

export interface StationAlert {
  ownerAlertAt: Date | null;
  errorReportedAt: Date | null;
  errorReportReason: string | null;
  voidedReason: string | null;
}

export interface StationAppointment extends Partial<StationAlert> {
  id: string;
  staffId: string;
  customerName: string;
  services: string[];
  notes?: string | null;
  start: Date;
  end: Date;
  status: AppointmentStatus;
  source: AppointmentSource;
  startedAt: Date | null;
  durationMinutes: number;
  extensionMinutes?: number;
  autoClosed?: boolean;
  needsServiceAssignment?: boolean;
  shortDurationFlag?: boolean;
  isServicePendingDefinition?: boolean;
  groupId?: string | null;
  turnDate?: string | null;
  dailyTurnNumber?: number | null;
}

export interface IStationRepository {
  operate(actor: StaffSession, command: StationCommand, now: () => Date): Promise<StationResult>;
}
