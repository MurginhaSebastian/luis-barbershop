import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import type { StaffAccount, StaffPinAccount, StaffPinRepository } from "@/application/use-cases/staff/authenticate-staff";
import type { StaffChanges, StaffManagementRepository } from "@/application/use-cases/staff/manage-staff";
import type { ServiceArea } from "@/core/entities/catalog";
import { CLEARED_PIN_LOCK, type PinLock, type StaffRole, type StaffSession } from "@/core/entities/staff-access";
import type { Db } from "../client";
import { appointments, barbers } from "../schema";
import { activeRealBarbers, realBarbers } from "./barber-visibility";

const accountFields = {
  staffId: barbers.id, name: barbers.name, slug: barbers.slug, area: barbers.area,
  allowStaffVoidActiveCut: barbers.allowStaffVoidActiveCut, allowStaffDeleteWaiting: barbers.allowStaffDeleteWaiting,
  role: barbers.role, isActive: barbers.active, tokenVersion: barbers.tokenVersion,
};
const permissions = { allowStaffVoidActiveCut: barbers.allowStaffVoidActiveCut, allowStaffDeleteWaiting: barbers.allowStaffDeleteWaiting };
const stationFields = { ...permissions, staffId: barbers.id, slug: barbers.slug, name: barbers.name, area: barbers.area };

export class DrizzleStaffRepository implements StaffPinRepository, StaffManagementRepository {
  constructor(private readonly db: Db) {}

  async findAccount(id: string): Promise<StaffAccount | null> {
    const [row] = await this.db.select(accountFields).from(barbers).where(eq(barbers.id, id));
    return row ?? null;
  }

  async findOwner(): Promise<StaffAccount | null> {
    const [row] = await this.db.select(accountFields).from(barbers).where(eq(barbers.role, "OWNER"));
    return row ?? null;
  }

  listForLogin() {
    return this.db.select({ slug: barbers.slug, name: barbers.name, role: barbers.role, area: barbers.area })
      .from(barbers).where(and(activeRealBarbers, isNotNull(barbers.slug))).orderBy(asc(barbers.role), asc(barbers.name));
  }

  listActiveStations() {
    return this.db.select(stationFields).from(barbers).where(activeRealBarbers).orderBy(asc(barbers.name));
  }

  async findActiveStation(slug: string) {
    const [row] = await this.db.select(stationFields).from(barbers).where(and(activeRealBarbers, eq(barbers.slug, slug)));
    return row ?? null;
  }

  listTeam() {
    return this.db.select({ ...accountFields, ...permissions, areas: barbers.areas,
      upcoming: sql<number>`(select count(*)::integer from ${appointments} as future
        where future.barber_id = "barbers"."id" and future.ends_at > now()
        and future.status in ('PENDING', 'CONFIRMED', 'AT_RISK', 'IN_PROGRESS'))`,
      hasPin: sql<boolean>`${barbers.pinHash} IS NOT NULL`, pinUpdatedAt: barbers.pinUpdatedAt,
      failedPinAttempts: barbers.failedPinAttempts, lockedUntil: barbers.lockedUntil, permanentlyLocked: barbers.permanentlyLocked })
      .from(barbers).where(realBarbers).orderBy(asc(barbers.role), asc(barbers.name));
  }

  async saveProfile(owner: StaffSession, changes: StaffChanges): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      if (!await this.lockOwner(tx, owner)) return false;
      const area: ServiceArea = changes.area === "SPA" ? "spa" : "barberia";
      const areas: ServiceArea[] | undefined = changes.areas?.map((item) => item === "SPA" ? "spa" : "barberia");
      const now = new Date();
      if (!changes.id) {
        const id = crypto.randomUUID();
        await tx.insert(barbers).values({ id, slug: `staff-${id}`, name: changes.name, areas: areas ?? [area], active: changes.isActive, allowStaffVoidActiveCut: changes.allowStaffVoidActiveCut, allowStaffDeleteWaiting: changes.allowStaffDeleteWaiting });
        return true;
      }
      const [profile] = await tx.select({ role: barbers.role, areas: barbers.areas, active: barbers.active }).from(barbers)
        .where(and(eq(barbers.id, changes.id), realBarbers)).for("update");
      if (!profile || (profile.role === "OWNER" && !changes.isActive)) return false;
      await tx.update(barbers).set({
        name: changes.name, areas: areas ?? (profile.areas[0] === area ? profile.areas : [area]), active: changes.isActive, updatedAt: now,
        allowStaffVoidActiveCut: changes.allowStaffVoidActiveCut, allowStaffDeleteWaiting: changes.allowStaffDeleteWaiting,
        ...(profile.active !== changes.isActive && { tokenVersion: sql`${barbers.tokenVersion} + 1` }),
      }).where(eq(barbers.id, changes.id));
      return true;
    });
  }

  async savePermission(owner: StaffSession, id: string, permission: "allowStaffVoidActiveCut" | "allowStaffDeleteWaiting", allowed: boolean): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      if (!await this.lockOwner(tx, owner)) return false;
      const rows = await tx.update(barbers).set({ [permission]: allowed, updatedAt: new Date() })
        .where(and(eq(barbers.id, id), eq(barbers.role, "STAFF"), realBarbers)).returning({ id: barbers.id });
      return rows.length === 1;
    });
  }

  async resetPin(owner: StaffSession, id: string, role: StaffRole, hash: string, now: Date): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      if (!await this.lockOwner(tx, owner)) return false;
      const changed = await tx.update(barbers).set({ pinHash: hash, pinUpdatedAt: now, ...CLEARED_PIN_LOCK,
        tokenVersion: sql`${barbers.tokenVersion} + 1`, updatedAt: now, slug: sql`coalesce(${barbers.slug}, ${`staff-${id}`})` })
        .where(and(eq(barbers.id, id), eq(barbers.role, role), realBarbers)).returning({ id: barbers.id });
      return changed.length === 1;
    });
  }

  private async lockOwner(tx: Pick<Db, "select">, owner: StaffSession): Promise<boolean> {
    if (owner.role !== "OWNER") return false;
    const [row] = await tx.select({ id: barbers.id }).from(barbers)
      .where(and(eq(barbers.id, owner.staffId), eq(barbers.role, "OWNER"), eq(barbers.active, true), eq(barbers.tokenVersion, owner.tokenVersion)))
      .for("update");
    return !!row;
  }

  async withPinAccount<T>(slug: string, work: (account: StaffPinAccount | null) => Promise<{ value: T; lock?: PinLock }>): Promise<T> {
    return this.db.transaction(async (tx) => {
      const [account] = await tx.select({ ...accountFields, pinHash: barbers.pinHash, failedPinAttempts: barbers.failedPinAttempts,
        lockedUntil: barbers.lockedUntil, permanentlyLocked: barbers.permanentlyLocked })
        .from(barbers).where(eq(barbers.slug, slug)).for("update");
      const { value, lock } = await work(account ?? null);
      if (account && lock) await tx.update(barbers).set({ ...lock, updatedAt: new Date() }).where(eq(barbers.id, account.staffId));
      return value;
    });
  }
}
