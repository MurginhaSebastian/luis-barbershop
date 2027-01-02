import type { CashAnalytics, CashPeriod } from "@/application/use-cases/billing/cash-bi";
import { formatPrice } from "@/presentation/lib/format";
import { CASH_TOLERANCE_CENTS, differenceLabel } from "@/core/cash-reconciliation";
export { differenceLabel };

export const bentoCard = "min-w-0 rounded-3xl border border-dark-outline bg-dark-elevated p-4 sm:p-5";

export function differenceTone(cents: number) {
  if (cents !== 0 && Math.abs(cents) <= CASH_TOLERANCE_CENTS) return "text-amber-200";
  return cents < 0 ? "text-red-200" : "text-emerald-200";
}

export function CashKpis({ analytics, period, variation }: { analytics: CashAnalytics; period: CashPeriod; variation: number | null }) {
  const today = period === "session";
  return <section aria-labelledby="cash-total" className="min-w-0 space-y-4 rounded-3xl border border-gold/30 bg-linear-to-br from-gold/15 via-dark-elevated to-dark-elevated p-5 sm:p-6">
    <h2 id="cash-total" className="text-sm font-semibold text-gold">{today ? "Total de hoy" : "Total del periodo"}</h2>
    <div className="flex flex-wrap items-center gap-3">
      <p className="min-w-0 break-words text-4xl font-semibold tracking-tight tabular-nums sm:text-5xl">{formatPrice(analytics.totalCents)}</p>
      {!today && <span className="rounded-full border border-dark-outline px-3 py-1 text-sm font-semibold tabular-nums" title="Frente al periodo anterior">{variation === null ? "Sin base anterior" : `${variation > 0 ? "+" : ""}${variation.toFixed(1).replace(".", ",")}%`}</span>}
    </div>
    {today && <dl className="grid grid-cols-3 gap-2 border-t border-dark-outline pt-3">
      <div className="min-w-0"><dt className="text-sm text-dark-muted">Atenciones</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{analytics.appointmentsCount}</dd></div>
      <div className="min-w-0"><dt className="text-sm text-dark-muted">Barbería</dt><dd className="mt-1 break-words font-semibold tabular-nums">{formatPrice(analytics.areas.BARBERIA)}</dd></div>
      <div className="min-w-0"><dt className="text-sm text-dark-muted">Spa</dt><dd className="mt-1 break-words font-semibold tabular-nums">{formatPrice(analytics.areas.SPA)}</dd></div>
    </dl>}
  </section>;
}
