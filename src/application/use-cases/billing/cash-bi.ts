import type { PAYMENT_METHODS, VALIDATION_STATUSES } from "@/core/compensation";
import type { StaffArea } from "@/core/entities/staff-access";
import { addDays, shopDateOf } from "@/core/scheduling/availability";

export const CASH_PERIODS = ["session", "7d", "30d", "history"] as const;
export type CashPeriod = typeof CASH_PERIODS[number];
type Method = typeof PAYMENT_METHODS[number];

export interface BiPayment {
  appointmentId: string;
  staffId: string;
  staffName: string;
  area: StaffArea;
  serviceNameSnapshot: string;
  amountCents: number;
  method: Method;
  validationStatus: typeof VALIDATION_STATUSES[number];
  createdAt: Date;
}

export interface BiExpense {
  amountCents: number;
  createdAt: Date;
}

interface RankingRow {
  name: string;
  amountCents: number;
  servicesCount: number;
}

export function parseCashPeriod(value: unknown): CashPeriod {
  return CASH_PERIODS.find(period => period === value) ?? "session";
}

/** La ventana incluye hoy en el calendario del local. */
export function cashPeriodDays(period: CashPeriod, today: string): string[] {
  const length = period === "7d" ? 7 : period === "30d" ? 30 : 0;
  return Array.from({ length }, (_, index) => addDays(today, index - length + 1));
}

function hourlyBucket(date: Date): string {
  // Lima no cambia de horario y UTC-05:00 queda explícito para agrupar los cobros.
  const local = new Date(date.getTime() - 5 * 60 * 60 * 1000).toISOString();
  return local.slice(0, 13) + ":00";
}

export function cashAnalytics(payments: readonly BiPayment[], expenses: readonly BiExpense[], days: readonly string[] = []) {
  const methods: Record<Method, number> = { YAPE: 0, TRANSFER: 0, CASH: 0 };
  const areas: Record<StaffArea, number> = { BARBERIA: 0, SPA: 0 };
  const appointments = new Set<string>();
  const professionals = new Map<string, RankingRow & { staffId: string; area: StaffArea }>();
  const services = new Map<string, RankingRow>();
  const trend = new Map(days.map(day => [day, 0]));
  let totalCents = 0;
  let pendingCount = 0;
  let pendingCents = 0;
  let disputedCount = 0;
  let disputedCents = 0;

  for (const payment of payments) {
    if (payment.validationStatus === "PENDING_VALIDATION") {
      pendingCount++;
      pendingCents += payment.amountCents;
      continue;
    }
    if (payment.validationStatus === "DISPUTED") {
      disputedCount++;
      disputedCents += payment.amountCents;
      continue;
    }
    totalCents += payment.amountCents;
    methods[payment.method] += payment.amountCents;
    areas[payment.area] += payment.amountCents;
    appointments.add(payment.appointmentId);
    const professionalKey = payment.staffId + ":" + payment.area;
    const professional = professionals.get(professionalKey) ?? {
      staffId: payment.staffId, area: payment.area, name: payment.staffName, amountCents: 0, servicesCount: 0,
    };
    professional.amountCents += payment.amountCents;
    professional.servicesCount++;
    professionals.set(professionalKey, professional);
    const service = services.get(payment.serviceNameSnapshot) ?? {
      name: payment.serviceNameSnapshot, amountCents: 0, servicesCount: 0,
    };
    service.amountCents += payment.amountCents;
    service.servicesCount++;
    services.set(payment.serviceNameSnapshot, service);
    const bucket = days.length ? shopDateOf(payment.createdAt) : hourlyBucket(payment.createdAt);
    trend.set(bucket, (trend.get(bucket) ?? 0) + payment.amountCents);
  }

  const rank = (a: RankingRow, b: RankingRow) => b.amountCents - a.amountCents || a.name.localeCompare(b.name, "es");
  return {
    totalCents, methods, areas, pendingCount, pendingCents, disputedCount, disputedCents,
    expenseCents: expenses.reduce((sum, expense) => sum + expense.amountCents, 0),
    appointmentsCount: appointments.size,
    averageTicketCents: appointments.size ? Math.round(totalCents / appointments.size) : 0,
    professionals: [...professionals.values()].sort(rank),
    services: [...services.values()].sort(rank),
    trend: [...trend.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([bucket, amountCents]) => ({ bucket, amountCents })),
  };
}

export type CashAnalytics = ReturnType<typeof cashAnalytics>;
