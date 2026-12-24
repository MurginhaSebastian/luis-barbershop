import { and, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { ownerAppointmentTargets, type OwnerAppointmentChange, type OwnerAppointmentSnapshot } from "@/application/use-cases/assistant/owner-appointment";
import { confirmationDeadline } from "@/core/entities/confirmation";
import type { StaffSession } from "@/core/entities/staff-access";
import { SlotUnavailableError } from "@/core/errors/domain-errors";
import { bookingWindow, shopDateOf, shopDayRange } from "@/core/scheduling/availability";
import { SLOT_STEP_MINUTES } from "@/core/scheduling/booking-policy";
import type { Db } from "../client";
import { appointments, barbers, bookingConfirmations } from "../schema";
import { isOverlapViolation, liveConflict, lockBarber, scheduleConflict } from "./appointment-repository";
import { findCapacityBlocks } from "./capacity-repository";
import { queueConflict } from "./queue-projection";

export const OWNER_CHANGEABLE_STATUSES = ["PENDING", "CONFIRMED", "AT_RISK"] as const;

/** Revalida la propuesta bajo los mismos locks que las reservas y aplica todos los cambios o ninguno. */
export class DrizzleOwnerAppointmentRepository {
  constructor(private readonly db: Db) {}

  async change(actor: StaffSession, members: readonly OwnerAppointmentSnapshot[], change: OwnerAppointmentChange, now: Date, preview = false): Promise<boolean> {
    if (actor.role !== "OWNER" || !members.length || new Set(members.map((member) => member.id)).size !== members.length) return false;
    const ids = members.map((member) => member.id);
    const targets = ownerAppointmentTargets(members, change);
    const fail = () => { throw new SlotUnavailableError(); };
    const today = shopDayRange(shopDateOf(now)).start;
    try {
      return await this.db.transaction(async (tx) => {
        const barberIds = [...new Set([...members.map((member) => member.barberId), ...targets.map((target) => target.barberId)])].sort();
        for (const barberId of barberIds) await lockBarber(tx, barberId);
        const [owner] = await tx.select({ id: barbers.id }).from(barbers).where(and(eq(barbers.id, actor.staffId), eq(barbers.isOwner, true), eq(barbers.active, true), eq(barbers.tokenVersion, actor.tokenVersion))).for("share");
        if (!owner) return false;
        const rows = await tx.select().from(appointments).where(inArray(appointments.id, ids)).for("update");
        if (rows.length !== members.length || members.some((member) => !rows.some((row) => row.id === member.id && row.groupId === member.groupId && row.status === member.status && row.barberId === member.barberId && row.startsAt.getTime() === Date.parse(member.start) && row.endsAt.getTime() === Date.parse(member.end) && row.startsAt >= today && OWNER_CHANGEABLE_STATUSES.some((status) => status === row.status)))) fail();
        if (change.groupId) {
          const all = await tx.select({ id: appointments.id }).from(appointments).where(and(eq(appointments.groupId, change.groupId), inArray(appointments.status, OWNER_CHANGEABLE_STATUSES), gt(appointments.endsAt, today))).for("update");
          if (members.some((member) => member.groupId !== change.groupId) || all.length !== ids.length || all.some((row) => !ids.includes(row.id))) fail();
        }
        if (!change.start) {
          if (!preview) await tx.update(appointments).set({ status: "CANCELLED", voidedAt: now, voidedByStaffId: actor.staffId, voidedReason: change.reason?.trim() || "Cancelación del propietario" }).where(inArray(appointments.id, ids));
          return true;
        }
        const { notBefore, notAfter } = bookingWindow(now, 0);
        const start = new Date(change.start);
        const unchanged = start.getTime() === Math.min(...members.map((member) => Date.parse(member.start)));
        if (start < notBefore || start > notAfter || (!unchanged && (start.getUTCMinutes() % SLOT_STEP_MINUTES !== 0 || start.getUTCSeconds() !== 0 || start.getUTCMilliseconds() !== 0))) fail();
        const staff = await tx.select({ id: barbers.id, area: barbers.area, active: barbers.active, demo: barbers.isDemo }).from(barbers).where(inArray(barbers.id, barberIds)).for("share");
        await tx.execute(sql`LOCK TABLE business_hours, staff_weekly_hours, schedule_blocks IN SHARE MODE`);
        for (const { member, target, barberId } of targets) {
          const previous = staff.find((item) => item.id === member.barberId);
          const next = staff.find((item) => item.id === barberId);
          if (!previous || !next || !next.active || next.demo || previous.area !== next.area || target.start > notAfter ||
            targets.some((other) => other.member.id !== member.id && other.barberId === barberId && target.overlaps(other.target)) ||
            await scheduleConflict(tx, barberId, target) || (await findCapacityBlocks(tx, barberId, target)).length > 0 ||
            await liveConflict(tx, barberId, target) || await queueConflict(tx, barberId, target, now)) fail();
          const overlaps = await tx.select({ id: appointments.id }).from(appointments).where(and(eq(appointments.barberId, barberId), inArray(appointments.status, OWNER_CHANGEABLE_STATUSES), lt(appointments.startsAt, target.end), gt(appointments.endsAt, target.start)));
          if (overlaps.some((row) => !ids.includes(row.id))) fail();
        }
        if (preview) return true;
        // Liberar temporalmente el bloque completo evita que la restricción EXCLUDE impida mover citas consecutivas.
        await tx.update(appointments).set({ status: "CANCELLED" }).where(inArray(appointments.id, ids));
        for (const { member, target, barberId } of targets) {
          await tx.update(appointments).set({ barberId, startsAt: target.start, endsAt: target.end, status: member.status, reminderSentAt: null }).where(eq(appointments.id, member.id));
          await tx.update(bookingConfirmations).set({ confirmBy: confirmationDeadline(target.start) }).where(eq(bookingConfirmations.appointmentId, member.id));
        }
        return true;
      });
    } catch (error) {
      if (error instanceof SlotUnavailableError || isOverlapViolation(error)) return false;
      throw error;
    }
  }
}
