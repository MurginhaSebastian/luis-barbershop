import type { IAppointmentRepository } from "@/application/ports/repositories/appointment-repository";
import type { IServiceRepository } from "@/application/ports/repositories/service-repository";
import type { IScheduleRepository } from "@/application/ports/repositories/schedule-repository";
import type { StationAlert, StationAppointment, StationProfile } from "@/application/ports/repositories/station-repository";
import type { TimeSlot } from "@/core/entities/time-slot";
import { CONSULTATION_CUT_ID } from "@/core/entities/catalog";
import { canOperateStation, canViewStation, canSeat, stationLabel, WAITING_FOR_CHAIR } from "@/core/entities/station";
import type { StaffSession } from "@/core/entities/staff-access";
import { activeQuickAbsence } from "@/core/scheduling/absence";
import { shopDateOf, shopDayRange } from "@/core/scheduling/availability";
import { loadBusinessHoursStatus } from "./station-business-hours";

interface StationDayDeps {
  appointments: IAppointmentRepository;
  services: IServiceRepository;
  schedule: IScheduleRepository;
  closeDueTurns?: (now: Date, staffId?: string) => Promise<number>;
  pendingAssignments?: (staffId: string) => Promise<import("@/core/entities/appointment").Appointment[]>;
  ownerAlerts?: (ids: string[]) => Promise<Map<string, StationAlert>>;
  shortAppointments: (ids: string[]) => Promise<Set<string>>;
  countCompleted: (staffId: string, range: TimeSlot) => Promise<number>;
}

export class GetStationDayUseCase {
  constructor(private readonly deps: StationDayDeps) {}

  async execute(actor: StaffSession, profile: StationProfile, now: Date) {
    if (!canViewStation(actor, profile.staffId)) return null;
    const canOperate = canOperateStation(actor, profile.staffId);
    await this.deps.closeDueTurns?.(now, profile.staffId);
    const range = shopDayRange(shopDateOf(now));
    const [appointments, services, completedCount, hours, blocks, pendingAssignments] = await Promise.all([
      this.deps.appointments.findByBarberInRange(profile.staffId, range),
      canOperate || actor.role === "OWNER" ? this.deps.services.findAllActive() : [],
      this.deps.countCompleted(profile.staffId, range),
      loadBusinessHoursStatus(this.deps.schedule, profile.staffId, now),
      this.deps.schedule.findBlocksFrom?.(now) ?? [],
      canOperate ? this.deps.pendingAssignments?.(profile.staffId) ?? [] : [],
    ]);
    const today = appointments.filter((a) => a.slot.overlaps(range));
    const flags = actor.role === "OWNER" ? await this.deps.shortAppointments(today.map(({ id }) => id)) : null;
    const alerts = actor.role === "OWNER" ? await this.deps.ownerAlerts?.(today.map(({ id }) => id)) : null;
    const view = (a: (typeof appointments)[number]): StationAppointment => ({
      id: a.id, staffId: a.barberId, customerName: a.customerName, services: a.isServicePendingDefinition ? ["Por definir"] : a.services.map(({ name }) => name),
      start: a.slot.start, end: a.slot.end, status: a.status, source: a.source, startedAt: a.startedAt,
      durationMinutes: a.slot.durationMinutes,
      extensionMinutes: a.extensionMinutes, autoClosed: a.autoClosed, needsServiceAssignment: a.needsServiceAssignment,
      notes: a.notes,
      isServicePendingDefinition: a.isServicePendingDefinition,
      groupId: a.groupId,
      turnDate: a.turnDate,
      dailyTurnNumber: a.dailyTurnNumber,
      ...(flags && { shortDurationFlag: flags.has(a.id) }),
      ...alerts?.get(a.id),
    });
    const timeline = today.map(view).sort((a, b) => a.start.getTime() - b.start.getTime());
    const live = appointments.find(({ status }) => status === "IN_PROGRESS");
    const upcoming = timeline.find(({ status, end }) =>
      (WAITING_FOR_CHAIR as readonly StationAppointment["status"][]).includes(status) && end > now);
    return {
      profile,
      absenceId: blocks.find((b) => activeQuickAbsence(b, profile.staffId, now))?.id ?? null,
      label: stationLabel(profile.slug, profile.area),
      live: live ? view(live) : null,
      next: upcoming && canSeat(upcoming.status, upcoming.start, upcoming.end, now) ? upcoming : null,
      freeUntil: upcoming?.start ?? null,
      timeline,
      completedCount,
      pendingAssignments: pendingAssignments.map(view),
      canOperate,
      canManageQueued: canOperate || actor.role === "OWNER",
      isWithinBusinessHours: hours.isWithinBusinessHours,
      nextOpeningLabel: hours.nextOpeningLabel,
      businessHoursMessage: hours.businessHoursMessage,
      services: services.filter((service) => service.id !== CONSULTATION_CUT_ID
        && (service.area ?? "barberia") === (profile.area === "SPA" ? "spa" : "barberia"))
        .map(({ id, name, durationMinutes }) => ({ id, name, durationMinutes })),
    };
  }
}

export type StationDay = NonNullable<Awaited<ReturnType<GetStationDayUseCase["execute"]>>>;
