import type { CashAnalytics } from "@/application/use-cases/billing/cash-bi";
import { formatPrice } from "@/presentation/lib/format";
import { STAFF_AREA_LABEL } from "@/core/entities/staff-access";
import { bentoCard } from "./kpis";

export function percent(value: number, total: number): number {
  return total > 0 ? value * 100 / total : 0;
}

export function percentLabel(value: number, total: number): string {
  return percent(value, total).toFixed(1).replace(".", ",") + "%";
}

export function CashDistribution({ analytics }: { analytics: CashAnalytics }) {
  const methods = [
    { label: "Yape", amount: analytics.methods.YAPE, color: "bg-gold" },
    { label: "Transferencia", amount: analytics.methods.TRANSFER, color: "bg-sky-300" },
    { label: "Efectivo", amount: analytics.methods.CASH, color: "bg-emerald-300" },
  ];
  const areas = [
    { label: STAFF_AREA_LABEL.BARBERIA, amount: analytics.areas.BARBERIA, color: "bg-gold" },
    { label: STAFF_AREA_LABEL.SPA, amount: analytics.areas.SPA, color: "bg-rose-300" },
  ];
  return <div className="grid min-w-0 gap-3 lg:grid-cols-2">
    <section className={bentoCard + " space-y-5"} aria-labelledby="payment-distribution">
      <header><h2 id="payment-distribution" className="font-headline text-xl">Por medio de pago</h2><p className="text-sm text-dark-muted">Distribución del total validado</p></header>
      <div className="flex h-5 w-full overflow-hidden rounded-full bg-dark-canvas" role="img"
        aria-label={methods.map(method => method.label + " " + percentLabel(method.amount, analytics.totalCents)).join(", ")}>
        {methods.map(method => <span key={method.label} className={method.color} style={{ width: percent(method.amount, analytics.totalCents) + "%" }} title={method.label + ": " + formatPrice(method.amount)} />)}
      </div>
      {analytics.totalCents === 0 && <p className="text-sm text-dark-muted">No hay cobros validados en este periodo.</p>}
      <div className="grid min-w-0 gap-3 sm:grid-cols-3">
        {methods.map(method => <div key={method.label} className="min-w-0 space-y-1">
          <p className="flex items-center gap-2 text-sm text-dark-muted"><span aria-hidden="true" className={"size-2.5 shrink-0 rounded-full " + method.color} />{method.label}</p>
          <p className="break-words text-2xl font-semibold tabular-nums">{formatPrice(method.amount)}</p>
          <p className="text-sm tabular-nums text-dark-muted">{percentLabel(method.amount, analytics.totalCents)}</p>
        </div>)}
      </div>
    </section>
    <section className={bentoCard + " space-y-5"} aria-labelledby="area-distribution">
      <header><h2 id="area-distribution" className="font-headline text-xl">Barbería y Spa</h2><p className="text-sm text-dark-muted">Participación en la caja compartida</p></header>
      {areas.map(area => <div key={area.label} className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
          <h3 className="text-sm font-medium">{area.label}</h3>
          <p className="break-words text-xl font-semibold tabular-nums">{formatPrice(area.amount)} <span className="text-sm font-normal text-dark-muted">{percentLabel(area.amount, analytics.totalCents)}</span></p>
        </div>
        <div className="h-3 overflow-hidden rounded-full bg-dark-canvas" role="img" aria-label={area.label + ": " + percentLabel(area.amount, analytics.totalCents)}>
          <div className={"h-full rounded-full " + area.color} style={{ width: percent(area.amount, analytics.totalCents) + "%" }} />
        </div>
      </div>)}
    </section>
  </div>;
}
