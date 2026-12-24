import { and, asc, eq, gte, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { StaffSession } from "@/core/entities/staff-access";
import { canAccommodateQueue, type QueueInput, type WaitingEntry } from "@/core/scheduling/waiting-queue";
import { turnDurationMinutes } from "@/core/scheduling/turn-duration";
import { activeCapacityRestriction } from "./capacity-repository";
import { CONSULTATION_CUT_ID } from "@/core/entities/catalog";
import { loadBusinessHoursStatus } from "@/application/use-cases/agenda/station-business-hours";
import type { StationResult } from "@/application/ports/repositories/station-repository";
import type { Db } from "../client";
import { barbers, services } from "../schema";
import { waitingQueue } from "../queue-schema";
import { scheduleQueries } from "./schedule-repository";
import { projectStationCapacity } from "./queue-projection";
import { reserveDailyTurns } from "./daily-turn-repository";

type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type QueryDb = Pick<Db, "select">;
export const lockWaitingQueue = (tx: Pick<Db, "execute">) =>
  tx.execute(sql`LOCK TABLE waiting_queue IN SHARE ROW EXCLUSIVE MODE`);

export class DrizzleQueueRepository {
  constructor(private readonly db: Db) {}

  async list(): Promise<WaitingEntry[]> {
    return this.db.select().from(waitingQueue).where(eq(waitingQueue.status, "WAITING")).orderBy(asc(waitingQueue.position));
  }

  async ownerAlerts(actor: StaffSession, from: Date) {
    if (actor.role !== "OWNER") return [];
    return this.db.select().from(waitingQueue).where(and(isNotNull(waitingQueue.ownerAlertAt), gte(waitingQueue.ownerAlertAt, from))).orderBy(asc(waitingQueue.ownerAlertAt));
  }

  async preview(actor: StaffSession, input: QueueInput, now: Date): Promise<StationResult> {
    return (await this.validate(this.db, actor, input, now)).result;
  }

  async add(actor: StaffSession, input: QueueInput, now: Date): Promise<StationResult> {
    return this.db.transaction(async (tx) => {
      await this.lock(tx);
      const check = await this.validate(tx, actor, input, now);
      if (check.result !== "ok" || check.duration === undefined) return check.result;
      const groupId = crypto.randomUUID();
      const turns = await reserveDailyTurns(tx, input.area, now, input.quantity);
      await tx.insert(waitingQueue).values(turns.map((turn, i) => ({
        ...turn,
        staffId: input.staffId,
        groupId,
        name: input.name?.trim()
          ? input.name.trim() + (input.quantity > 1 ? ` (${i + 1}/${input.quantity})` : "")
          : `En espera #${turn.dailyTurnNumber}`,
        serviceId: input.serviceId || null,
        durationMinutes: check.duration!,
        isServicePendingDefinition: !input.serviceId,
        createdAt: now,
      })));
      return "ok";
    });
  }

  async change(actor: StaffSession, id: string, command: { action: "remove"; reason?: string } | { action: "up" | "down" } | { action: "move"; staffId: string | null } | { action: "define-service"; serviceId: string | null }, now: Date): Promise<StationResult> {
    return this.db.transaction(async (tx) => {
      await this.lock(tx);
      const [account] = await tx.select().from(barbers).where(eq(barbers.id, actor.staffId)).for("share");
      if (!account?.active || account.tokenVersion !== actor.tokenVersion || account.role !== actor.role) return "forbidden";
      const [entry] = await tx.select().from(waitingQueue).where(eq(waitingQueue.id, id));
      if (!entry || entry.status !== "WAITING") return "not-found";
      if (actor.role !== "OWNER" && entry.staffId !== actor.staffId) return "forbidden";
      if (command.action === "remove") {
        if (actor.role !== "OWNER" && !account.allowStaffDeleteWaiting) return "forbidden";
        await tx.update(waitingQueue).set({ status: "CANCELLED", voidedAt: now, voidedByStaffId: actor.staffId,
          voidedReason: command.reason?.trim() || null, ownerAlertAt: actor.role === "STAFF" ? now : null }).where(eq(waitingQueue.id, id));
      } else if (command.action === "define-service") {
        const service = await this.findService(tx, entry.area, command.serviceId);
        if (command.serviceId && !service) return "not-found";
        const durationMinutes = turnDurationMinutes(service?.durationMinutes, entry.area);
        if (durationMinutes > turnDurationMinutes(entry.durationMinutes, entry.area) && !canAccommodateQueue(
          await projectStationCapacity(tx, now, entry.id), { area: entry.area, staffId: entry.staffId, quantity: 1 }, durationMinutes,
        )) return "no-time";
        await tx.update(waitingQueue).set({ serviceId: service?.id ?? null, durationMinutes, isServicePendingDefinition: !service }).where(eq(waitingQueue.id, id));
      } else if (command.action === "move") {
        if (actor.role !== "OWNER") return "forbidden";
        if (command.staffId === entry.staffId) return "ok";
        const validated = await this.validate(tx, actor, { area: entry.area, staffId: command.staffId, quantity: 1, serviceId: entry.serviceId }, now, true, entry.id);
        if (validated.result !== "ok") return validated.result;
        await tx.update(waitingQueue).set({ staffId: command.staffId }).where(eq(waitingQueue.id, id));
      } else {
        const sameQueue = entry.staffId ? eq(waitingQueue.staffId, entry.staffId) : isNull(waitingQueue.staffId);
        const preceding = await tx.select().from(waitingQueue).where(and(eq(waitingQueue.area, entry.area), eq(waitingQueue.status, "WAITING"), sameQueue))
          .orderBy(asc(waitingQueue.position));
        const prior = preceding[preceding.findIndex((row) => row.id === id) + (command.action === "up" ? -1 : 1)];
        if (prior) {
          await tx.update(waitingQueue).set({ position: prior.position }).where(eq(waitingQueue.id, id));
          await tx.update(waitingQueue).set({ position: entry.position }).where(eq(waitingQueue.id, prior.id));
        }
      }
      return "ok";
    });
  }

  private async lock(tx: Transaction) {
    await tx.execute(sql`LOCK TABLE business_hours, staff_weekly_hours, schedule_blocks IN SHARE MODE`);
    await lockWaitingQueue(tx);
  }

  private async findService(db: QueryDb, area: QueueInput["area"], id?: string | null) {
    if (!id || id === CONSULTATION_CUT_ID) return null;
    const [service] = await db.select().from(services).where(and(eq(services.id, id), eq(services.active, true),
      eq(services.area, area === "SPA" ? "spa" : "barberia"))).for("share");
    return service ?? null;
  }

  private async validate(db: QueryDb, actor: StaffSession, input: QueueInput, now: Date, existing = false, excludingWaitingId?: string):
    Promise<{ result: StationResult; duration?: number }> {
    if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 5 || (input.name?.length ?? 0) > 60)
      return { result: "conflict" };
    const [account] = await db.select().from(barbers).where(eq(barbers.id, actor.staffId));
    if (!account?.active || account.tokenVersion !== actor.tokenVersion || account.role !== actor.role ||
      (actor.role !== "OWNER" && actor.staffId !== input.staffId)) return { result: "forbidden" };
    const candidates = await db.select().from(barbers).where(and(eq(barbers.area, input.area), eq(barbers.active, true),
      input.staffId ? eq(barbers.id, input.staffId) : undefined));
    if (candidates.length === 0) return { result: "not-found" };
    const statuses = await Promise.all(candidates.map(async (staff) => {
      const hours = await loadBusinessHoursStatus(scheduleQueries(db), staff.id, now);
      return hours.isWithinBusinessHours && (existing || !await activeCapacityRestriction(db, staff.id, now));
    }));
    if (!statuses.some(Boolean)) return { result: "conflict" };
    const service = await this.findService(db, input.area, input.serviceId);
    if (input.serviceId && !service) return { result: "not-found" };
    const duration = turnDurationMinutes(service?.durationMinutes, input.area);
    if (!canAccommodateQueue(await projectStationCapacity(db, now, excludingWaitingId), input, duration)) return { result: "no-time" };
    return { result: "ok", duration };
  }
}

export async function nextWaiting(db: QueryDb, staffId: string, area: QueueInput["area"]) {
  const entries = await db.select().from(waitingQueue).where(and(eq(waitingQueue.area, area), eq(waitingQueue.status, "WAITING"),
    or(eq(waitingQueue.staffId, staffId), isNull(waitingQueue.staffId)))).orderBy(asc(waitingQueue.position));
  return entries.find((row) => row.staffId === staffId) ?? entries[0];
}
