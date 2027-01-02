import type { CashAnalytics } from "@/application/use-cases/billing/cash-bi";
import { formatPrice } from "@/presentation/lib/format";
import { bentoCard } from "./kpis";

const dayLabel = (bucket: string) => `${bucket.slice(8, 10)}/${bucket.slice(5, 7)}`;

export function CashTrend({ analytics }: { analytics: CashAnalytics }) {
  const points = analytics.trend;
  const maximum = Math.max(0, ...points.map(point => point.amountCents));
  const width = 300;
  const height = 132;
  const step = width / Math.max(points.length, 1);
  return <section className={bentoCard + " space-y-4"} aria-labelledby="cash-trend">
    <h2 id="cash-trend" className="font-headline text-xl">Tendencia diaria</h2>
    {maximum > 0 ? <div className="min-w-0 space-y-2">
      <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-2">
        <div className="flex flex-col justify-between text-right text-xs tabular-nums text-dark-muted" aria-hidden="true">
          <span>{formatPrice(maximum)}</span><span>{formatPrice(Math.round(maximum / 2))}</span><span>{formatPrice(0)}</span>
        </div>
        <div className="min-w-0">
          <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="h-36 w-full sm:h-48" role="img" aria-label="Ingresos verificados diarios en Lima">
            {[0, height / 2, height].map(y => <line key={y} x1="0" y1={y} x2={width} y2={y} className="stroke-dark-outline" strokeWidth="0.8" vectorEffect="non-scaling-stroke" />)}
            {points.map((point, index) => {
              const barHeight = point.amountCents / maximum * height;
              return <rect key={point.bucket} x={index * step + step * 0.12} y={height - barHeight} width={step * 0.76} height={barHeight} rx="1.5" className="fill-gold"><title>{dayLabel(point.bucket)} · {formatPrice(point.amountCents)}</title></rect>;
            })}
          </svg>
          <div className="flex justify-between gap-2 pt-2 text-xs tabular-nums text-dark-muted" aria-hidden="true">
            <span>{dayLabel(points[0].bucket)}</span><span>{dayLabel(points[Math.floor(points.length / 2)].bucket)}</span><span>{dayLabel(points[points.length - 1].bucket)}</span>
          </div>
        </div>
      </div>
      <details className="text-sm text-dark-muted"><summary className="flex min-h-11 cursor-pointer items-center rounded-lg focus-visible:outline-2 focus-visible:outline-gold">Ver valores por día</summary>
        <ul className="grid gap-1 sm:grid-cols-2">{points.map(point => <li key={point.bucket} className="flex justify-between gap-2 tabular-nums"><span>{dayLabel(point.bucket)}</span><span>{formatPrice(point.amountCents)}</span></li>)}</ul>
      </details>
    </div> : <p className="rounded-xl bg-dark-canvas p-4 text-sm text-dark-muted">Sin cobros verificados en el periodo.</p>}
  </section>;
}
