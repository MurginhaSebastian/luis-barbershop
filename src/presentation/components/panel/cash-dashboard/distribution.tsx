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

type Segment = { label: string; amount: number; color: string; stroke: string };

function paymentSegments(analytics: CashAnalytics): Segment[] {
  return [
    { label: "Yape", amount: analytics.methods.YAPE, color: "bg-gold", stroke: "stroke-gold" },
    { label: "Transferencia", amount: analytics.methods.TRANSFER, color: "bg-sky-300", stroke: "stroke-sky-300" },
    { label: "Efectivo", amount: analytics.methods.CASH, color: "bg-emerald-300", stroke: "stroke-emerald-300" },
  ];
}

export function TodayPaymentMethods({ analytics }: { analytics: CashAnalytics }) {
  const methods = paymentSegments(analytics);
  return <section className={bentoCard + " space-y-3"} aria-labelledby="today-methods">
    <h2 id="today-methods" className="font-headline text-lg">Medios de pago</h2>
    <div className="flex h-3 overflow-hidden rounded-full bg-dark-canvas" aria-hidden="true">
      {methods.map(method => <span key={method.label} className={method.color} style={{ width: `${percent(method.amount, analytics.totalCents)}%` }} />)}
    </div>
    <dl className="grid grid-cols-3 gap-2">
      {methods.map(method => <div key={method.label} className="min-w-0">
        <dt className="flex flex-wrap items-center gap-1 text-xs text-dark-muted sm:text-sm"><span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${method.color}`} />{method.label}</dt>
        <dd className="mt-1 break-words font-semibold tabular-nums">{formatPrice(method.amount)}</dd>
      </div>)}
    </dl>
  </section>;
}

function Donut({ title, segments, total }: { title: string; segments: Segment[]; total: number }) {
  return <section className={bentoCard + " space-y-4"} aria-label={title}>
    <h2 className="font-headline text-xl">{title}</h2>
    <div className="grid min-w-0 grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] items-center gap-3 sm:gap-5">
      <svg viewBox="0 0 120 120" className="mx-auto w-full max-w-40" role="img" aria-label={segments.map(s => `${s.label}: ${percentLabel(s.amount, total)}`).join(", ")}>
        <circle cx="60" cy="60" r="45" fill="none" strokeWidth="14" className="stroke-dark-canvas" />
        {segments.map((segment, index) => {
          const share = percent(segment.amount, total);
          const before = segments.slice(0, index).reduce((sum, item) => sum + percent(item.amount, total), 0);
          return share > 0 && <circle key={segment.label} cx="60" cy="60" r="45" fill="none" pathLength="100" strokeWidth="14" strokeDasharray={`${share} ${100 - share}`} strokeDashoffset={-before} transform="rotate(-90 60 60)" className={segment.stroke} />;
        })}
      </svg>
      <dl className="min-w-0 space-y-3">
        {segments.map(segment => <div key={segment.label} className="min-w-0">
          <dt className="flex items-center gap-1.5 text-sm text-dark-muted"><span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${segment.color}`} />{segment.label}</dt>
          <dd className="break-words font-semibold tabular-nums">{formatPrice(segment.amount)} <span className="text-xs font-normal text-dark-muted">{percentLabel(segment.amount, total)}</span></dd>
        </div>)}
      </dl>
    </div>
  </section>;
}

export function CashDistribution({ analytics }: { analytics: CashAnalytics }) {
  const areas = [
    { label: STAFF_AREA_LABEL.BARBERIA, amount: analytics.areas.BARBERIA, color: "bg-gold", stroke: "stroke-gold" },
    { label: STAFF_AREA_LABEL.SPA, amount: analytics.areas.SPA, color: "bg-rose-300", stroke: "stroke-rose-300" },
  ];
  return <div className="grid min-w-0 gap-3 lg:grid-cols-2">
    <Donut title="Medios de pago" segments={paymentSegments(analytics)} total={analytics.totalCents} />
    <Donut title="Barbería vs. Spa" segments={areas} total={analytics.totalCents} />
  </div>;
}
