import { and, eq, isNull, sql } from "drizzle-orm";
import type { OwnerServiceChange } from "@/application/use-cases/assistant/owner-action";
import { CONSULTATION_CUT_ID } from "@/core/entities/catalog";
import { assertValidService } from "@/core/catalog/rules";
import type { StaffSession } from "@/core/entities/staff-access";
import type { Db } from "../client";
import { barbers, services, ownerServiceAudits } from "../schema";


const normalized = (name: string) => name.trim().normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
export class DrizzleOwnerServiceRepository {
  constructor(private readonly db: Db) {}
  async change(actor: StaffSession, { before, after }: OwnerServiceChange, now: Date, preview = false) {
    assertValidService(after);
    if (actor.role !== "OWNER" || after.id === CONSULTATION_CUT_ID || (before && before.id !== after.id)) return false;
    return this.db.transaction(async (tx) => {
      const [owner] = await tx.select({ id: barbers.id }).from(barbers).where(and(eq(barbers.id, actor.staffId), eq(barbers.isOwner, true), eq(barbers.active, true), eq(barbers.tokenVersion, actor.tokenVersion)));
      if (!owner) return false;
      await tx.execute(sql`LOCK TABLE services IN SHARE ROW EXCLUSIVE MODE`);
      const rows = await tx.select().from(services).where(isNull(services.deletedAt));
      const current = rows.find((row) => row.id === after.id);
      if (before ? !current || current.name !== before.name || current.area !== before.area || current.active !== before.active || current.priceCents !== before.priceCents || current.durationMinutes !== before.durationMinutes : !!current) return false;
      if (rows.some((row) => row.id !== after.id && row.area === after.area && normalized(row.name) === normalized(after.name))) throw new Error("Ya existe un servicio con ese nombre en la misma área.");
      if (preview) return true;
      const values = { name: after.name, area: after.area ?? "barberia", active: after.active, priceCents: after.priceCents, durationMinutes: after.durationMinutes };
      if (before) await tx.update(services).set(values).where(eq(services.id, after.id));
      else await tx.insert(services).values({ id: after.id, ...values });
      await tx.insert(ownerServiceAudits).values({ actorId: actor.staffId, serviceId: after.id, changedAt: now, before, after });
      return true;
    });
  }
}
