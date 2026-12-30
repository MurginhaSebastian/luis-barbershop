import type { CashComparison } from "@/application/use-cases/billing/cash-comparison";
import type { CashPeriod } from "@/application/use-cases/billing/cash-bi";
import { formatPrice } from "@/presentation/lib/format";
import { bentoCard } from "./kpis";

const signedPrice = (cents: number) => (cents > 0 ? "+" : "") + formatPrice(cents);
const signedPercent = (percent: number | null) => percent === null ? "Sin historial suficiente" : (percent > 0 ? "+" : "") + percent.toFixed(1).replace(".", ",") + "%";

export function CashComparisonPanel({ comparison, period }: { comparison: CashComparison; period: CashPeriod }) {
  const { periodDelta, month, projectedCents, weekdayAverageCents } = comparison;
  return <section className={bentoCard + " space-y-4"} aria-labelledby="cash-comparison">
    <h2 id="cash-comparison" className="font-headline text-xl">Proyección y comparativa mensual</h2>
    {periodDelta && <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl border border-dark-outline px-3 py-2 text-sm">
      <span className="text-dark-muted">{period === "7d" ? "7" : "30"} días frente al periodo anterior ({formatPrice(periodDelta.previousCents)})</span>
      <strong className="tabular-nums">{signedPrice(periodDelta.deltaCents)} · {signedPercent(periodDelta.deltaPercent)}</strong>
    </div>}
    <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4">
      <div className="min-w-0"><p className="text-sm text-dark-muted">Mes actual · hasta hoy</p><p className="mt-1 break-words text-lg font-semibold tabular-nums">{formatPrice(month.currentCents)}</p><p className="text-sm tabular-nums text-dark-muted">Δ {signedPercent(month.deltaPercent)}</p></div>
      <div className="min-w-0"><p className="text-sm text-dark-muted">Mes anterior · completo</p><p className="mt-1 break-words text-lg font-semibold tabular-nums">{formatPrice(month.previousCents)}</p></div>
      <div className="min-w-0"><p className="text-sm text-dark-muted">Estimación cierre de mes</p><p className="mt-1 break-words text-lg font-semibold tabular-nums text-gold">{projectedCents === null ? "—" : formatPrice(projectedCents)}</p><p className="text-xs text-dark-muted">{projectedCents === null ? "Sin historial suficiente" : `${comparison.recordedDays} días con datos · ${comparison.elapsedDays}/${comparison.daysInMonth} días del mes`}</p></div>
      <div className="min-w-0"><p className="text-sm text-dark-muted">Promedio mismo día de semana</p><p className="mt-1 break-words text-lg font-semibold tabular-nums">{weekdayAverageCents === null ? "—" : formatPrice(weekdayAverageCents)}</p><p className="text-xs text-dark-muted">{weekdayAverageCents === null ? "Sin historial suficiente" : `${comparison.weekdayRecords} de las últimas 4 semanas`}</p></div>
    </div>
  </section>;
}
