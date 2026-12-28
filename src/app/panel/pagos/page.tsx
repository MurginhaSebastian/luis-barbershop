import type { Metadata } from "next";
import { Suspense } from "react";
import { and, asc, desc, eq } from "drizzle-orm";
import { getDb } from "@/infrastructure/db/client";
import { appointments, barbers, cashExpenses, cashSessions, servicePayments, staffCompensationRules } from "@/infrastructure/db/schema";
import { DrizzleOwnerAlertRepository } from "@/infrastructure/db/repositories/owner-alert-repository";
import { consolidateCash } from "@/application/use-cases/billing/cash";
import { compensationRuleSchema } from "@/application/use-cases/billing/rule-schema";
import { shopDateOf } from "@/core/scheduling/availability";
import { PaymentSettings } from "@/presentation/components/panel/payment-settings";
import { CashPanel } from "@/presentation/components/panel/cash-panel";
import type { CashView, PayProfessional, PayRule } from "@/presentation/components/panel/billing-model";
import { requireOwner } from "../session";
import { listUnpaidTurns } from "@/app/api/panel/caja/read-payments";
import { UnpaidTurns } from "@/presentation/components/panel/staff-payments";
import { AutoRefresh } from "@/presentation/components/panel/auto-refresh";

export const metadata: Metadata = { title: "Pagos y equipo" };

export default function PagosPage() {
  return <main className="mx-auto w-full max-w-7xl p-4 pb-24 sm:p-6">
    <Suspense fallback={<p className="min-h-96 text-muted-foreground">Cargando pagos y caja…</p>}><Payments /></Suspense>
  </main>;
}

async function Payments() {
  const owner = await requireOwner();
  const db = getDb();
  const today = shopDateOf(new Date());
  const [staff, rules, sessions, alerts, unpaid] = await Promise.all([
    db.select({ id: barbers.id, name: barbers.name, area: barbers.area }).from(barbers)
      .where(and(eq(barbers.active, true), eq(barbers.isDemo, false))).orderBy(desc(barbers.isOwner), asc(barbers.name)),
    db.select().from(staffCompensationRules).orderBy(desc(staffCompensationRules.effectiveFrom)),
    db.select().from(cashSessions).orderBy(desc(cashSessions.openedAt)).limit(1),
    new DrizzleOwnerAlertRepository(db).list(owner),
    listUnpaidTurns(db, owner),
  ]);
  const professionals: PayProfessional[] = staff.map(person => ({
    ...person,
    rules: rules.filter(rule => rule.staffId === person.id).map((row): PayRule => ({
      id: row.id, payPeriod: row.payPeriod, effectiveFrom: row.effectiveFrom, effectiveTo: row.effectiveTo,
      rule: compensationRuleSchema.parse(row), showGoalProgressToStaff: row.showGoalProgressToStaff, notes: row.notes,
    })),
  }));
  const session = sessions[0];
  let cash: CashView | null = null;
  if (session) {
    const [payments, expenses] = await Promise.all([
      db.select({
        id: servicePayments.id, serviceNameSnapshot: servicePayments.serviceNameSnapshot,
        amountCents: servicePayments.amountCents, method: servicePayments.method, validationStatus: servicePayments.validationStatus,
        staffId: appointments.barberId, staffName: barbers.name, turnArea: appointments.turnArea, staffArea: barbers.area,
      }).from(servicePayments).innerJoin(appointments, eq(appointments.id, servicePayments.appointmentId))
        .innerJoin(barbers, eq(barbers.id, appointments.barberId)).where(eq(servicePayments.cashSessionId, session.id)),
      db.select({ amount: cashExpenses.amountCents }).from(cashExpenses).where(eq(cashExpenses.cashSessionId, session.id)),
    ]);
    const rows = payments.map(row => ({ ...row, area: row.turnArea ?? row.staffArea }));
    cash = {
      id: session.id, status: session.status, pending: rows.filter(row => row.validationStatus === "PENDING_VALIDATION"),
      report: consolidateCash(session.openingAmountCents, expenses.reduce((sum, item) => sum + item.amount, 0),
        session.countedAmountCents ?? 0, rows.filter(row => row.validationStatus !== "PENDING_VALIDATION")),
    };
  }
  const reviews = alerts.filter(alert => alert.kind === "short-cut").map(alert => ({
    appointmentId: alert.subjectId, eventAt: alert.eventAt.toISOString(), professional: alert.professional, client: alert.client,
  }));
  return <div className="space-y-6 rounded-2xl bg-dark-canvas p-4 text-on-dark-canvas sm:p-6">
    <header className="space-y-1">
      <h1 className="font-heading text-4xl">Pagos y equipo</h1>
      <p className="text-sm text-dark-muted">Compensaciones del equipo y caja compartida de Barbería y Spa.</p>
    </header>
    <CashPanel key={cash?.id ?? "new"} cash={cash} reviews={reviews} />
    <UnpaidTurns turns={unpaid} owner />
    <PaymentSettings professionals={professionals} today={today} />
    <AutoRefresh />
  </div>;
}
