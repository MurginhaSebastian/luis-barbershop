import { and, count, desc, eq, gte, isNull, lt, notExists, or, sql } from "drizzle-orm";
import { cashAnalytics, cashPeriodDays, type CashPeriod } from "@/application/use-cases/billing/cash-bi";
import { cashComparison, comparisonStart } from "@/application/use-cases/billing/cash-comparison";
import { consolidateCash } from "@/application/use-cases/billing/cash";
import { BillingError } from "@/application/use-cases/billing/contracts";
import type { StaffSession } from "@/core/entities/staff-access";
import { shopDateOf, shopDayRange } from "@/core/scheduling/availability";
import type { Db } from "@/infrastructure/db/client";
import { appointments, appointmentServices, barbers, cashExpenses, cashSessions, servicePayments } from "@/infrastructure/db/schema";
import { DrizzleOwnerAlertRepository } from "@/infrastructure/db/repositories/owner-alert-repository";
import { listUnpaidTurns } from "./read-payments";

export async function paymentRows(db: Db, where: ReturnType<typeof eq>) {
  const rows = await db.select({
    id: servicePayments.id, appointmentId: servicePayments.appointmentId,
    serviceNameSnapshot: servicePayments.serviceNameSnapshot, amountCents: servicePayments.amountCents,
    method: servicePayments.method, validationStatus: servicePayments.validationStatus, createdAt: servicePayments.createdAt,
    staffId: appointments.barberId, staffName: barbers.name, turnArea: appointments.turnArea, staffArea: barbers.area,
  }).from(servicePayments).innerJoin(appointments, eq(appointments.id, servicePayments.appointmentId))
    .innerJoin(barbers, eq(barbers.id, appointments.barberId)).where(where)
    .orderBy(desc(servicePayments.createdAt));
  return rows.map(row => ({ ...row, area: row.turnArea ?? row.staffArea }));
}

export function expenseRows(db: Db, where: ReturnType<typeof eq>) {
  return db.select({ id: cashExpenses.id, amountCents: cashExpenses.amountCents, description: cashExpenses.description,
    createdAt: cashExpenses.createdAt, staffName: barbers.name })
    .from(cashExpenses).innerJoin(barbers, eq(barbers.id, cashExpenses.createdByStaffId))
    .where(where).orderBy(desc(cashExpenses.createdAt));
}

export function readClosedSessions(db: Db, filter?: ReturnType<typeof and>) {
  return db.select({
    id: cashSessions.id, status: cashSessions.status, openedAt: cashSessions.openedAt, closedAt: cashSessions.closedAt,
    expectedAmountCents: cashSessions.expectedAmountCents, countedAmountCents: cashSessions.countedAmountCents,
    differenceCents: cashSessions.differenceCents,
    totalValidatedCents: sql<number>`coalesce(sum(${servicePayments.amountCents}), 0)`.mapWith(Number),
  }).from(cashSessions).leftJoin(servicePayments, and(eq(servicePayments.cashSessionId, cashSessions.id), eq(servicePayments.validationStatus, "VERIFIED")))
    .where(and(eq(cashSessions.status, "CLOSED"), filter))
    .groupBy(cashSessions.id).orderBy(desc(cashSessions.closedAt), desc(cashSessions.id));
}

/** Lectura exclusiva de OWNER; la identidad se obtiene de la sesión del panel. */
export async function loadCashDashboard(db: Db, actor: StaffSession, period: CashPeriod, now: Date, page = 1) {
  if (actor.role !== "OWNER") throw new BillingError(403, "Solo OWNER puede consultar los indicadores de caja.");
  const today = shopDateOf(now);
  const days = cashPeriodDays(period, today);
  const revenueDay = sql<string>`to_char(${servicePayments.createdAt} AT TIME ZONE 'America/Lima', 'YYYY-MM-DD')`;
  const [sessions, alerts, unpaid, history, staff, unassigned, dailyRevenue] = await Promise.all([
    db.select().from(cashSessions).orderBy(desc(sql`${cashSessions.status} = 'OPEN'`), desc(cashSessions.openedAt)).limit(1),
    new DrizzleOwnerAlertRepository(db).list(actor),
    listUnpaidTurns(db, actor),
    period === "history" ? readClosedSessions(db).limit(31).offset((page - 1) * 30) : [],
    db.select({ staffId: barbers.id, name: barbers.name, area: barbers.area }).from(barbers)
      .where(and(eq(barbers.active, true), eq(barbers.isDemo, false))),
    db.select({ total: count() }).from(appointments).where(and(eq(appointments.status, "COMPLETED"),
      isNull(appointments.voidedAt), or(eq(appointments.needsServiceAssignment, true),
        eq(appointments.isServicePendingDefinition, true),
        notExists(db.select({ appointmentId: appointmentServices.appointmentId }).from(appointmentServices)
          .where(eq(appointmentServices.appointmentId, appointments.id)))))),
    db.select({ day: revenueDay, amountCents: sql<number>`sum(${servicePayments.amountCents})`.mapWith(Number) })
      .from(servicePayments).where(and(eq(servicePayments.validationStatus, "VERIFIED"),
        gte(servicePayments.createdAt, shopDayRange(comparisonStart(period, today)).start),
        lt(servicePayments.createdAt, shopDayRange(today).end)))
      .groupBy(revenueDay),
  ]);
  const latest = sessions[0];
  const session = latest && (latest.status === "OPEN" || (latest.closedAt && shopDateOf(latest.closedAt) === today)) ? latest : undefined;
  const [currentPayments, currentExpenses] = session ? await Promise.all([
    paymentRows(db, eq(servicePayments.cashSessionId, session.id)),
    expenseRows(db, eq(cashExpenses.cashSessionId, session.id)),
  ]) : [[], []];
  const cash = session ? {
    id: session.id, status: session.status, openedAt: session.openedAt.toISOString(),
    closedAt: session.closedAt?.toISOString() ?? null,
    pending: currentPayments.filter(row => row.validationStatus === "PENDING_VALIDATION"),
    expenses: currentExpenses.map(expense => ({ ...expense, createdAt: expense.createdAt.toISOString() })),
    report: (() => {
      const report = consolidateCash(session.openingAmountCents, currentExpenses.reduce((sum, row) => sum + row.amountCents, 0),
        session.countedAmountCents ?? 0, currentPayments.filter(row => row.validationStatus !== "PENDING_VALIDATION"));
      if (session.status === "CLOSED") return { ...report, expectedCents: session.expectedAmountCents ?? report.expectedCents, differenceCents: session.differenceCents ?? report.differenceCents };
      return report;
    })(),
  } : null;
  const rangeStart = shopDayRange(days[0] ?? today).start;
  const rangeEnd = shopDayRange(today).end;
  const [payments, expenses] = period !== "history" ? await Promise.all([
    paymentRows(db, and(gte(servicePayments.createdAt, rangeStart), lt(servicePayments.createdAt, rangeEnd))!),
    expenseRows(db, and(gte(cashExpenses.createdAt, rangeStart), lt(cashExpenses.createdAt, rangeEnd))!),
  ]) : [[], []];
  const reviews = alerts.filter(alert => alert.kind === "short-cut").map(alert => ({
    appointmentId: alert.subjectId, eventAt: alert.eventAt.toISOString(), professional: alert.professional, client: alert.client,
  }));
  return {
    cash, unpaid, staff, analytics: cashAnalytics(payments, expenses, days), comparison: cashComparison(dailyRevenue, period, today),
    reviews,
    movements: payments.map(row => ({ ...row, createdAt: row.createdAt.toISOString() })),
    dailyExpenses: expenses.map(row => ({ ...row, createdAt: row.createdAt.toISOString() })),
    disputable: payments.filter(row => row.validationStatus === "VERIFIED").map(row => ({
      id: row.id, serviceNameSnapshot: row.serviceNameSnapshot, amountCents: row.amountCents,
      method: row.method, staffName: row.staffName, area: row.area, createdAt: row.createdAt.toISOString(),
    })),
    inconsistencies: {
      pending: currentPayments.filter(row => row.validationStatus === "PENDING_VALIDATION").length,
      disputed: currentPayments.filter(row => row.validationStatus === "DISPUTED").length,
      durationAlerts: reviews.length, withoutService: unassigned[0]?.total ?? 0,
    },
    historyHasMore: history.length > 30,
    history: history.slice(0, 30).map(row => ({
      ...row, openedAt: row.openedAt.toISOString(), closedAt: row.closedAt?.toISOString() ?? null,
    })),
  };
}
