import type { ReactNode } from "react";
import type { CashAnalytics, CashPeriod } from "@/application/use-cases/billing/cash-bi";
import type { CashView } from "../billing-model";
import { formatPrice } from "@/presentation/lib/format";
import { cn } from "@/presentation/lib/utils";

const heroNumber = "min-w-0 break-words text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl lg:text-5xl";
const secondaryNumber = "min-w-0 break-words text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl";
export const bentoCard = "min-w-0 rounded-3xl border border-dark-outline bg-dark-elevated p-4 sm:p-5";

export function differenceLabel(cents: number) {
  return cents === 0 ? "Cuadrada" : cents > 0 ? "Sobrante" : "Faltante";
}

export function differenceTone(cents: number) {
  return cents < 0 ? "text-red-200" : "text-emerald-200";
}

function Metric({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
  return <div className={bentoCard + " space-y-2"}>
    <p className="text-sm font-medium text-dark-muted">{label}</p>
    <p className={secondaryNumber}>{value}</p>
    {children}
  </div>;
}

export function CashKpis({ analytics, cash, period, alertCount }: {
  analytics: CashAnalytics; cash: CashView | null; period: CashPeriod; alertCount: number;
}) {
  const report = cash?.report;
  const closed = cash?.status === "CLOSED";
  return <section aria-label="Indicadores de caja" className="space-y-3">
    <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <article className="min-w-0 space-y-4 rounded-3xl border border-gold/30 bg-linear-to-br from-gold/15 via-dark-elevated to-dark-elevated p-5 sm:col-span-2 sm:p-6">
        <p className="text-sm font-semibold text-gold">Total validado {period !== "session" && "· periodo"}</p>
        <p className={heroNumber + " text-on-dark-elevated"}>{formatPrice(analytics.totalCents)}</p>
        <div className="grid grid-cols-2 gap-3 border-t border-dark-outline pt-3 sm:grid-cols-4">
          <div className="min-w-0"><p className="text-sm text-dark-muted">Atenciones con cobro</p><p className="mt-1 text-lg font-semibold tabular-nums">{analytics.appointmentsCount}</p></div>
          <div className="min-w-0"><p className="text-sm text-dark-muted">Ticket promedio</p><p className="mt-1 break-words text-lg font-semibold tabular-nums">{formatPrice(analytics.averageTicketCents)}</p></div>
          <div className="min-w-0"><p className="text-sm text-dark-muted">Barbería</p><p className="mt-1 break-words text-lg font-semibold tabular-nums">{formatPrice(analytics.areas.BARBERIA)}</p></div>
          <div className="min-w-0"><p className="text-sm text-dark-muted">Spa</p><p className="mt-1 break-words text-lg font-semibold tabular-nums">{formatPrice(analytics.areas.SPA)}</p></div>
        </div>
      </article>
      <article className={bentoCard + " flex flex-col justify-between gap-3"}>
        <div><p className="text-sm font-semibold text-dark-muted">Efectivo esperado</p>
          <p className={heroNumber + " mt-3"}>{report ? formatPrice(report.expectedCents) : "—"}</p></div>
        <div className="space-y-1 text-sm tabular-nums text-dark-muted">
          <p>{cash ? (closed ? "Última sesión" : "Sesión actual") : "Sin sesión"}</p>
          {report && <p>{formatPrice(report.openingCents)} + {formatPrice(report.totals.CASH)} − {formatPrice(report.expensesCents)}</p>}
        </div>
      </article>
      <article className={bentoCard + " flex flex-col justify-between gap-3"}>
        <div><p className="text-sm font-semibold text-dark-muted">Diferencia de cuadre</p>
          <p className={cn(heroNumber, "mt-3", closed && report ? differenceTone(report.differenceCents) : "text-dark-muted")}>
            {closed && report ? formatPrice(report.differenceCents) : "—"}
          </p></div>
        <p className="text-sm text-dark-muted">{closed && report ? differenceLabel(report.differenceCents) : cash ? "Por contar al cierre" : "Sin sesión"}</p>
      </article>
    </div>
    <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-5">
      <Metric label="Yape" value={formatPrice(analytics.methods.YAPE)} />
      <Metric label="Transferencia" value={formatPrice(analytics.methods.TRANSFER)} />
      <Metric label="Efectivo" value={formatPrice(analytics.methods.CASH)} />
      <Metric label="Egresos" value={formatPrice(analytics.expenseCents)} />
      <a href="#pending-payments" className={bentoCard + " col-span-2 space-y-2 hover:border-gold/50 lg:col-span-1"}>
        <p className="text-sm font-medium text-amber-200">Por validar / alertas</p>
        <p className={secondaryNumber}>{formatPrice(analytics.pendingCents)}</p>
        <p className="text-sm tabular-nums text-dark-muted">{analytics.pendingCount} {analytics.pendingCount === 1 ? "cobro" : "cobros"} · {alertCount} {alertCount === 1 ? "alerta" : "alertas"}</p>
        <p className="text-sm tabular-nums text-dark-muted">Disputados: {analytics.disputedCount} · {formatPrice(analytics.disputedCents)}</p>
      </a>
    </div>
  </section>;
}
