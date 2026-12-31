import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { and, asc, desc, eq } from "drizzle-orm";
import { getDb } from "@/infrastructure/db/client";
import { barbers, staffCompensationRules } from "@/infrastructure/db/schema";
import { compensationRuleSchema } from "@/application/use-cases/billing/rule-schema";
import { shopDateOf } from "@/core/scheduling/availability";
import { PaymentSettings } from "@/presentation/components/panel/payment-settings";
import type { PayProfessional, PayRule } from "@/presentation/components/panel/billing-model";
import { requirePanelSession } from "../session";
import { AutoRefresh } from "@/presentation/components/panel/auto-refresh";

export const metadata: Metadata = { title: "Pagos y equipo" };

export default function PagosPage() {
  return <main className="mx-auto w-full max-w-7xl p-4 pb-24 sm:p-6">
    <Suspense fallback={<p className="min-h-96 text-muted-foreground">Cargando pagos…</p>}><Payments /></Suspense>
  </main>;
}

async function Payments() {
  await requirePanelSession({ forbiddenForStaff: true });
  const db = getDb();
  const today = shopDateOf(new Date());
  const [staff, rules] = await Promise.all([
    db.select({ id: barbers.id, name: barbers.name, area: barbers.area }).from(barbers)
      .where(and(eq(barbers.active, true), eq(barbers.isDemo, false))).orderBy(desc(barbers.isOwner), asc(barbers.name)),
    db.select().from(staffCompensationRules).orderBy(desc(staffCompensationRules.effectiveFrom)),
  ]);
  const professionals: PayProfessional[] = staff.map(person => ({
    ...person,
    rules: rules.filter(rule => rule.staffId === person.id).map((row): PayRule => ({
      id: row.id, payPeriod: row.payPeriod, effectiveFrom: row.effectiveFrom, effectiveTo: row.effectiveTo,
      rule: compensationRuleSchema.parse(row), showGoalProgressToStaff: row.showGoalProgressToStaff, notes: row.notes,
    })),
  }));
  return <div className="space-y-6 rounded-2xl bg-dark-canvas p-4 text-on-dark-canvas sm:p-6">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div className="space-y-1">
        <h1 className="font-heading text-4xl">Pagos y equipo</h1>
        <p className="text-sm text-dark-muted">Compensaciones, reglas de pago e historial del equipo.</p>
      </div>
      <Link href="/panel/caja" className="inline-flex min-h-11 items-center rounded-lg border border-gold/40 px-4 font-semibold text-gold hover:bg-gold/10">Ir a Caja</Link>
    </header>
    <PaymentSettings professionals={professionals} today={today} />
    <AutoRefresh />
  </div>;
}
