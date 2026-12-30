import { formatPrice, formatTime12 } from "@/presentation/lib/format";
import { bentoCard, differenceLabel, differenceTone } from "./kpis";
import { cn } from "@/presentation/lib/utils";

interface HistoryEntry {
  id: string;
  status: "OPEN" | "CLOSED";
  openedAt: string;
  closedAt: string | null;
  expectedAmountCents: number | null;
  countedAmountCents: number | null;
  differenceCents: number | null;
  totalValidatedCents: number;
}

const amount = (cents: number | null) => cents === null ? "—" : formatPrice(cents);
const date = new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", dateStyle: "medium" });

export function CashHistory({ sessions }: { sessions: HistoryEntry[] }) {
  return <section className={bentoCard + " space-y-4"} aria-labelledby="cash-history">
    <header><h2 id="cash-history" className="font-headline text-2xl">Historial de sesiones</h2><p className="text-sm text-dark-muted">Aperturas y cierres de la caja compartida.</p></header>
    {!sessions.length && <p className="rounded-2xl bg-dark-canvas p-5 text-center text-sm text-dark-muted">Aún no hay sesiones registradas.</p>}
    <ul className="divide-y divide-dark-outline">
      {sessions.map(session => <li key={session.id} className="grid min-w-0 grid-cols-2 gap-3 py-4 lg:grid-cols-[minmax(0,1.4fr)_repeat(4,minmax(0,1fr))] lg:items-center">
        <div className="col-span-2 min-w-0 lg:col-span-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold">{date.format(new Date(session.openedAt))}</p>
            <span className={cn("rounded-full border px-2 py-1 text-xs font-medium", session.status === "OPEN"
              ? "border-emerald-400/25 text-emerald-200" : "border-dark-outline text-dark-muted")}>{session.status === "OPEN" ? "Abierta" : "Cerrada"}</span>
          </div>
          <p className="mt-1 text-sm tabular-nums text-dark-muted">{formatTime12(session.openedAt)}{session.closedAt && " – " + (date.format(new Date(session.closedAt)) === date.format(new Date(session.openedAt)) ? "" : date.format(new Date(session.closedAt)) + " · ") + formatTime12(session.closedAt)}</p>
        </div>
        <div className="min-w-0"><p className="text-sm text-dark-muted">Total validado</p><p className="break-words text-lg font-semibold tabular-nums text-gold">{amount(session.totalValidatedCents)}</p></div>
        <div className="min-w-0"><p className="text-sm text-dark-muted">Esperado</p><p className="break-words text-lg font-semibold tabular-nums">{amount(session.expectedAmountCents)}</p></div>
        <div className="min-w-0"><p className="text-sm text-dark-muted">Contado</p><p className="break-words text-lg font-semibold tabular-nums">{amount(session.countedAmountCents)}</p></div>
        <div className="min-w-0"><p className="text-sm text-dark-muted">Diferencia</p>
          <p className={cn("break-words text-lg font-semibold tabular-nums", session.differenceCents !== null && differenceTone(session.differenceCents))}>{amount(session.differenceCents)}</p>
          {session.differenceCents !== null && <p className="text-sm text-dark-muted">{differenceLabel(session.differenceCents)}</p>}
        </div>
      </li>)}
    </ul>
  </section>;
}
