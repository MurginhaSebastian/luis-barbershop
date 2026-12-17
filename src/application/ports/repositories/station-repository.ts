import type { StaffArea, StaffSession } from "@/core/entities/staff-access";
import type { AppointmentSource, AppointmentStatus } from "@/core/entities/appointment";

export type StationCommand =
  | { action: "walk-in"; staffId: string; serviceId: string; customerName?: string }
  | { action: "seat" | "finish"; staffId: string; appointmentId: string };

export type StationResult = "ok" | "forbidden" | "not-found" | "conflict";

export interface StationProfile {
  staffId: string;
  slug: string | null;
  name: string;
  area: StaffArea;
}

export interface StationAppointment {
  id: string;
  staffId: string;
  customerName: string;
  services: string[];
  start: Date;
  end: Date;
  status: AppointmentStatus;
  source: AppointmentSource;
  startedAt: Date | null;
  durationMinutes: number;
  shortDurationFlag?: boolean;
}

export interface IStationRepository {
  operate(actor: StaffSession, command: StationCommand, now: () => Date): Promise<StationResult>;
}
