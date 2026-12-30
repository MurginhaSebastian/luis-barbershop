import type { CashAnalytics } from "@/application/use-cases/billing/cash-bi";
import type { StaffArea } from "@/core/entities/staff-access";
import { STAFF_AREA_LABEL } from "@/core/entities/staff-access";
import { formatPrice } from "@/presentation/lib/format";
import { bentoCard } from "./kpis";
import { percent, percentLabel } from "./distribution";

interface StaffEntry {
  staffId: string;
  name: string;
  area: StaffArea;
}

function RankingItem({ name, detail, amount, total }: { name: string; detail: string; amount: number; total: number }) {
  return <li className="min-w-0 space-y-2 border-t border-dark-outline py-3 first:border-t-0">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <div className="min-w-0 flex-1">
        <p className="break-words font-semibold">{name}</p>
        <p className="text-sm tabular-nums text-dark-muted">{detail}</p>
      </div>
      <div className="min-w-0 text-right">
        <p className="break-words text-lg font-semibold tabular-nums">{formatPrice(amount)}</p>
        <p className="text-sm tabular-nums text-dark-muted">{percentLabel(amount, total)}</p>
      </div>
    </div>
    <div className="h-1.5 overflow-hidden rounded-full bg-dark-canvas" aria-hidden="true">
      <div className="h-full rounded-full bg-gold" style={{ width: percent(amount, total) + "%" }} />
    </div>
  </li>;
}

export function CashRankings({ analytics, staff }: { analytics: CashAnalytics; staff: StaffEntry[] }) {
  const professionals = [...analytics.professionals];
  for (const person of staff) {
    if (!professionals.some(row => row.staffId === person.staffId)) professionals.push({ ...person, amountCents: 0, servicesCount: 0 });
  }
  return <div className="grid min-w-0 gap-3 lg:grid-cols-2">
    <section className={bentoCard} aria-labelledby="staff-ranking">
      <header className="mb-3"><h2 id="staff-ranking" className="font-headline text-xl">Por profesional</h2><p className="text-sm text-dark-muted">Aporte al total de cobros validados</p></header>
      {professionals.length ? <ul>{professionals.map(person => <RankingItem key={person.staffId + ":" + person.area}
        name={person.name} detail={STAFF_AREA_LABEL[person.area] + " · " + person.servicesCount + " servicios"}
        amount={person.amountCents} total={analytics.totalCents} />)}</ul> : <p className="py-4 text-sm text-dark-muted">Sin profesionales con actividad.</p>}
    </section>
    <section className={bentoCard} aria-labelledby="service-ranking">
      <header className="mb-3"><h2 id="service-ranking" className="font-headline text-xl">Top servicios</h2><p className="text-sm text-dark-muted">Según el nombre registrado al cobrar</p></header>
      {analytics.services.length ? <ul>{analytics.services.slice(0, 5).map(service => <RankingItem key={service.name}
        name={service.name} detail={service.servicesCount + " cobros validados"} amount={service.amountCents} total={analytics.totalCents} />)}</ul>
        : <p className="py-4 text-sm text-dark-muted">Aún no hay servicios con cobros verificados.</p>}
      {analytics.services.length > 5 && <details className="border-t border-dark-outline pt-3"><summary className="cursor-pointer text-sm font-semibold text-gold">Ver otros {analytics.services.length - 5} servicios</summary>
        <ul>{analytics.services.slice(5).map(service => <RankingItem key={service.name} name={service.name}
          detail={service.servicesCount + " cobros validados"} amount={service.amountCents} total={analytics.totalCents} />)}</ul></details>}
    </section>
  </div>;
}
