import type { CashAnalytics, CashPeriod } from "@/application/use-cases/billing/cash-bi";
import { formatPrice } from "@/presentation/lib/format";
import { bentoCard } from "./kpis";

function bucketLabel(bucket: string, hourly: boolean) {
  const date = bucket.slice(8, 10) + "/" + bucket.slice(5, 7);
  return hourly ? bucket.slice(11, 16) : date;
}

export function CashTrend({ analytics, period }: { analytics: CashAnalytics; period: CashPeriod }) {
  const points = analytics.trend;
  const maximum = Math.max(0, ...points.map(point => point.amountCents));
  const hourly = period === "session";
  const grid = { gridTemplateColumns: "repeat(" + points.length + ", minmax(0, 1fr))" };
  const labelEvery = Math.max(1, Math.ceil(points.length / 5));
  return <section className={bentoCard + " space-y-4"} aria-labelledby="cash-trend">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 id="cash-trend" className="font-headline text-xl">Tendencia de ingresos</h2>
        <p className="text-sm text-dark-muted">Cobros verificados · {hourly ? "Por hora de Lima" : "Por día de Lima"}</p></div>
      <p className="text-lg font-semibold tabular-nums text-gold">{formatPrice(analytics.totalCents)}</p>
    </header>
    {maximum > 0 ? <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-2 sm:gap-4">
      <div className="flex h-36 flex-col justify-between text-right text-xs tabular-nums text-dark-muted sm:h-44 sm:text-sm" aria-hidden="true">
        <span>{formatPrice(maximum)}</span><span>{formatPrice(Math.round(maximum / 2))}</span><span>{formatPrice(0)}</span>
      </div>
      <div className="min-w-0">
        <div className="relative h-36 sm:h-44">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex flex-col justify-between"><div className="border-t border-dark-outline" /><div className="border-t border-dark-outline" /><div className="border-t border-dark-outline" /></div>
          <div className="relative grid size-full items-end gap-px sm:gap-1" style={grid} role="img" aria-label="Ingresos verificados por intervalo">
            {points.map(({ bucket, amountCents }) => <div key={bucket} className="flex h-full min-w-0 items-end justify-center"
              title={bucket.replace("T", " ") + " · " + formatPrice(amountCents)}>
              <span className="w-full max-w-10 rounded-t-md bg-gold hover:bg-gold/80 sm:rounded-t-lg" style={{ height: (amountCents / maximum * 100) + "%" }} />
            </div>)}
          </div>
        </div>
        <div className="grid gap-px pt-2 text-xs tabular-nums text-dark-muted sm:gap-1 sm:text-sm" style={grid} aria-hidden="true">
          {points.map((point, index) => {
            const show = index === 0 || index === points.length - 1 || (index % labelEvery === 0 && points.length - 1 - index >= labelEvery);
            return <span key={point.bucket} className="flex min-w-0 justify-center whitespace-nowrap">{show ? bucketLabel(point.bucket, hourly) : ""}</span>;
          })}
        </div>
        <details className="mt-3 text-sm text-dark-muted">
          <summary className="cursor-pointer py-2">Ver valores por {hourly ? "hora" : "día"}</summary>
          <ul className="grid gap-1 sm:grid-cols-2">{points.map(point => <li key={point.bucket} className="flex justify-between gap-2 tabular-nums">
            <span>{point.bucket.replace("T", " ")}</span><span>{formatPrice(point.amountCents)}</span>
          </li>)}</ul>
        </details>
      </div>
    </div> : <div className="grid min-h-44 place-items-center rounded-2xl border border-dashed border-dark-outline bg-dark-canvas p-4 text-center text-sm text-dark-muted">
      La tendencia aparecerá cuando haya cobros verificados en este periodo.
    </div>}
  </section>;
}
