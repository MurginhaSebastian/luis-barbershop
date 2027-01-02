import Link from "next/link";
import { formatPrice, formatTime12 } from "@/presentation/lib/format";
import { bentoCard, differenceLabel, differenceTone } from "./kpis";
import { cn } from "@/presentation/lib/utils";

interface HistoryEntry {
  id: string;
  closedAt: string | null;
  countedAmountCents: number | null;
  differenceCents: number | null;
  totalValidatedCents: number;
}

const amount = (cents: number | null) => cents === null ? "—" : formatPrice(cents);
const date = new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", dateStyle: "medium" });

export function CashHistory({ sessions, page, hasMore }: { sessions: HistoryEntry[]; page: number; hasMore: boolean }) {
  return <section className={bentoCard + " space-y-4"} aria-labelledby="cash-history">
    <header><h2 id="cash-history" className="font-headline text-2xl">Historial de cierres</h2><p className="text-sm text-dark-muted">Caja compartida · Página {page}</p></header>
    {!sessions.length && <p className="rounded-2xl bg-dark-canvas p-5 text-center text-sm text-dark-muted">No hay cierres en esta página.</p>}
    <ul className="divide-y divide-dark-outline">
      {sessions.map(session => <li key={session.id} className="grid min-w-0 grid-cols-2 gap-3 py-4 lg:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))] lg:items-center">
        <div className="col-span-2 min-w-0 lg:col-span-1">
          {session.closedAt && <p className="font-semibold">{date.format(new Date(session.closedAt))} · {formatTime12(session.closedAt)}</p>}
        </div>
        <div className="min-w-0"><p className="text-sm text-dark-muted">Total validado</p><p className="break-words text-lg font-semibold tabular-nums text-gold">{amount(session.totalValidatedCents)}</p></div>
        <div className="min-w-0"><p className="text-sm text-dark-muted">Efectivo contado</p><p className="break-words text-lg font-semibold tabular-nums">{amount(session.countedAmountCents)}</p></div>
        <div className="min-w-0"><p className="text-sm text-dark-muted">Diferencia</p>
          <p className={cn("break-words text-lg font-semibold tabular-nums", session.differenceCents !== null && differenceTone(session.differenceCents))}>{amount(session.differenceCents)}</p>
          {session.differenceCents !== null && <p className="text-sm text-dark-muted">{differenceLabel(session.differenceCents)}</p>}
        </div>
      </li>)}
    </ul>
    <nav aria-label="Páginas de cierres" className="flex justify-center gap-4">
      {page > 1 && <Link className="inline-flex min-h-11 items-center px-4" href={`?periodo=history&pagina=${page - 1}`}>Anterior</Link>}
      {hasMore && <Link className="inline-flex min-h-11 items-center rounded-xl border border-dark-outline px-4 text-gold" href={`?periodo=history&pagina=${page + 1}`}>Ver más</Link>}
    </nav>
  </section>;
}
