import { and, eq, sql } from "drizzle-orm";
import type { StaffSession } from "@/core/entities/staff-access";
import type { OwnerAlert, OwnerAlertKind } from "@/application/ports/repositories/owner-alert-repository";
import type { Db } from "../client";
import { barbers, ownerAlertReviews } from "../schema";

const pendingAlerts = sql`
  WITH alerts AS (
    SELECT 'report' AS kind, a.id AS "subjectId", date_trunc('milliseconds', a.error_reported_at) AS "eventAt", a.barber_id AS "staffId",
      b.name AS professional, a.customer_name AS client, r.name AS actor, a.error_report_reason AS reason,
      a.daily_turn_number AS "turnNumber", a.status IN ('IN_PROGRESS', 'COMPLETED') AS "canVoid"
    FROM appointments a JOIN barbers b ON b.id = a.barber_id
    LEFT JOIN barbers r ON r.id = a.error_reported_by_staff_id
    WHERE a.error_reported_at IS NOT NULL
    UNION ALL
    SELECT 'cut-void', a.id, date_trunc('milliseconds', a.voided_at), a.barber_id, b.name, a.customer_name, r.name, a.voided_reason,
      a.daily_turn_number, false
    FROM appointments a JOIN barbers b ON b.id = a.barber_id JOIN barbers r ON r.id = a.voided_by_staff_id
    WHERE a.voided_at IS NOT NULL AND r.role = 'STAFF'
    UNION ALL
    SELECT 'waiting-void', q.id, date_trunc('milliseconds', q.voided_at), q.staff_id, COALESCE(b.name, 'Cola general'), q.name, r.name, q.voided_reason,
      q.daily_turn_number, false
    FROM waiting_queue q LEFT JOIN barbers b ON b.id = q.staff_id JOIN barbers r ON r.id = q.voided_by_staff_id
    WHERE q.voided_at IS NOT NULL AND r.role = 'STAFF'
    UNION ALL
    SELECT 'short-cut', a.id, date_trunc('milliseconds', a.completed_at), a.barber_id, b.name, a.customer_name, r.name, NULL, a.daily_turn_number, false
    FROM appointments a JOIN barbers b ON b.id = a.barber_id LEFT JOIN barbers r ON r.id = a.completed_by_staff_id
    WHERE a.short_duration_flag AND a.completed_at IS NOT NULL
  )
  SELECT alerts.* FROM alerts LEFT JOIN owner_alert_reviews reviewed
    ON reviewed.kind = alerts.kind AND reviewed.subject_id = alerts."subjectId" AND reviewed.event_at = alerts."eventAt"
  WHERE reviewed.subject_id IS NULL ORDER BY alerts."eventAt" DESC`;

type RawAlert = Omit<OwnerAlert, "eventAt"> & { eventAt: Date | string };

export class DrizzleOwnerAlertRepository {
  constructor(private readonly db: Db) {}

  async list(owner: StaffSession): Promise<OwnerAlert[]> {
    if (owner.role !== "OWNER") return [];
    return (await this.db.execute<RawAlert>(pendingAlerts)).rows.map((row) => ({ ...row, eventAt: new Date(row.eventAt) }));
  }

  async review(owner: StaffSession, kind: OwnerAlertKind, subjectId: string, eventAt: Date): Promise<boolean> {
    if (owner.role !== "OWNER") return false;
    return this.db.transaction(async (tx) => {
      const [account] = await tx.select({ id: barbers.id }).from(barbers).where(and(eq(barbers.id, owner.staffId),
        eq(barbers.role, "OWNER"), eq(barbers.active, true), eq(barbers.tokenVersion, owner.tokenVersion))).for("share");
      if (!account) return false;
      const { rows } = await tx.execute<RawAlert>(pendingAlerts);
      if (!rows.some((alert) => alert.kind === kind && alert.subjectId === subjectId && new Date(alert.eventAt).getTime() === eventAt.getTime())) return false;
      await tx.insert(ownerAlertReviews).values({ kind, subjectId, eventAt, reviewedByStaffId: owner.staffId }).onConflictDoNothing();
      return true;
    });
  }
}
