import { and, eq, sql } from "drizzle-orm";
import type { StaffSession } from "@/core/entities/staff-access";
import { BillingError } from "@/application/use-cases/billing/contracts";
import type { Db } from "@/infrastructure/db/client";
import { auditLogs, barbers, cashSessions } from "@/infrastructure/db/schema";

export type BillingTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

export function billingTransaction<T>(db: Db, actor: StaffSession, work: (tx: BillingTransaction) => Promise<T>): Promise<T> {
  return db.transaction(async tx => {
    // Serializa apertura, cobros, validación, egresos y cierre en la caja compartida.
    await tx.execute(sql`select pg_advisory_xact_lock(2303, 1)`);
    const [account] = await tx.select({ id: barbers.id }).from(barbers)
      .where(and(eq(barbers.id, actor.staffId), eq(barbers.role, actor.role), eq(barbers.active, true), eq(barbers.tokenVersion, actor.tokenVersion))).for("share");
    if (!account) throw new BillingError(401, "Sesión caducada.");
    return work(tx);
  });
}

export async function openCashSession(tx: BillingTransaction) {
  const [session] = await tx.select().from(cashSessions).where(eq(cashSessions.status, "OPEN")).for("update");
  if (!session) throw new BillingError(409, "La caja está cerrada.");
  return session;
}

export async function audit(tx: BillingTransaction, actor: StaffSession, action: string, subjectType: string, subjectId: string, before: unknown, after: unknown) {
  await tx.insert(auditLogs).values({ actorId: actor.staffId, action, subjectType, subjectId, before, after });
}
