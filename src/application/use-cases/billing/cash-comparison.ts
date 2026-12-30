import { addDays } from "@/core/scheduling/availability";
import { cashPeriodDays, type CashPeriod } from "./cash-bi";

export interface DailyRevenue {
  day: string;
  amountCents: number;
}

function monthBounds(today: string) {
  const first = today.slice(0, 7) + "-01";
  const previous = addDays(first, -1).slice(0, 7) + "-01";
  const next = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 1)).toISOString().slice(0, 10);
  return { first, previous, next };
}

/** Earliest day required for all comparisons, inclusive. */
export function comparisonStart(period: CashPeriod, today: string): string {
  const days = cashPeriodDays(period, today);
  return [monthBounds(today).previous, addDays(today, -28), ...(days.length ? [addDays(days[0], -days.length)] : [])].sort()[0];
}

function delta(currentCents: number, previousCents: number) {
  const deltaCents = currentCents - previousCents;
  return { currentCents, previousCents, deltaCents, deltaPercent: previousCents > 0 ? deltaCents / previousCents * 100 : null };
}

export function cashComparison(revenue: readonly DailyRevenue[], period: CashPeriod, today: string) {
  const { first, previous, next } = monthBounds(today);
  const sum = (start: string, end: string) => revenue.reduce((total, row) => row.day >= start && row.day < end ? total + row.amountCents : total, 0);
  const dayAfterToday = addDays(today, 1);
  const days = cashPeriodDays(period, today);
  const periodDelta = days.length ? delta(sum(days[0], dayAfterToday), sum(addDays(days[0], -days.length), days[0])) : null;
  const month = delta(sum(first, dayAfterToday), sum(previous, first));
  const recordedDays = new Set(revenue.filter(row => row.day >= first && row.day <= today).map(row => row.day)).size;
  const elapsedDays = Number(today.slice(8));
  const daysInMonth = Number(addDays(next, -1).slice(8));
  const weekdayDays = new Set([7, 14, 21, 28].map(n => addDays(today, -n)));
  const weekdayRows = revenue.filter(row => weekdayDays.has(row.day));
  return {
    periodDelta, month, recordedDays, elapsedDays, daysInMonth,
    projectedCents: recordedDays >= 2 ? Math.round(month.currentCents / elapsedDays * daysInMonth) : null,
    weekdayAverageCents: weekdayRows.length >= 2 ? Math.round(weekdayRows.reduce((total, row) => total + row.amountCents, 0) / weekdayRows.length) : null,
    weekdayRecords: weekdayRows.length,
  };
}

export type CashComparison = ReturnType<typeof cashComparison>;
