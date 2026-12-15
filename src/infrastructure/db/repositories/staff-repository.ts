import { and, asc, eq, isNotNull } from "drizzle-orm";
import type { StaffAccount, StaffPinAccount, StaffPinRepository } from "@/application/use-cases/staff/authenticate-staff";
import type { PinLock } from "@/core/entities/staff-access";
import type { Db } from "../client";
import { barbers } from "../schema";

const accountFields = {
  staffId: barbers.id, name: barbers.name, slug: barbers.slug, area: barbers.area,
  role: barbers.role, isActive: barbers.active, tokenVersion: barbers.tokenVersion,
};

export class DrizzleStaffRepository implements StaffPinRepository {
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
      .from(barbers).where(and(eq(barbers.active, true), isNotNull(barbers.slug))).orderBy(asc(barbers.role), asc(barbers.name));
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
