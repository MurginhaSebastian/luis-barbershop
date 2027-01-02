import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { CashPeriod } from "@/application/use-cases/billing/cash-bi";
import { formatLongDate, formatTime12 } from "@/presentation/lib/format";
import { cn } from "@/presentation/lib/utils";

const periods: { id: CashPeriod; label: string }[] = [
  { id: "session", label: "Hoy" },
  { id: "7d", label: "7 días" },
  { id: "30d", label: "30 días" },
  { id: "history", label: "Historial" },
];

export function CashHeader({ period, cash, month }: {
  month: string;
  period: CashPeriod;
  cash: { status: "OPEN" | "CLOSED"; openedAt: string } | null;
}) {
  const open = cash?.status === "OPEN";
  return <header className="space-y-3 sm:space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
      <div className="min-w-0 space-y-1 sm:space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-heading text-4xl tracking-tight sm:text-5xl">Caja</h1>
          {period === "session" && <span className={cn("inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm font-medium",
            open ? "border-emerald-400/25 bg-emerald-400/10 text-emerald-200" : "border-dark-outline bg-dark-elevated text-dark-muted")}>
            <span aria-hidden="true" className={cn("size-2 rounded-full", open ? "bg-emerald-400" : "bg-dark-muted")} />
            {open ? "Abierta" : "Cerrada"}
          </span>}
        </div>
        <p className="text-sm text-dark-muted">Barbería y Spa · Caja compartida</p>
        {period === "session" && cash && <p className="text-sm tabular-nums text-dark-muted">
          <span className="sm:hidden">Abrió {formatTime12(cash.openedAt)} · {new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", day: "numeric", month: "short" }).format(new Date(cash.openedAt))}</span>
          <span className="hidden sm:inline">Apertura: {formatLongDate(cash.openedAt)} · {formatTime12(cash.openedAt)} (Lima)</span>
        </p>}
      </div>
      <Link href="/panel/pagos" className="hidden min-h-11 items-center gap-1 rounded-full border border-dark-outline px-4 text-sm font-semibold text-gold hover:bg-gold/10 sm:inline-flex">
        Pagos y equipo <ChevronRight aria-hidden="true" className="size-4" />
      </Link>
    </div>
    <div className="flex min-w-0 flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
    <nav aria-label="Periodo de caja" className="grid w-full min-w-0 grid-cols-4 gap-1 rounded-2xl border border-dark-outline bg-dark-elevated p-1 sm:w-fit">
      {periods.map(({ id, label }) => <Link key={id} href={id === "session" ? "/panel/caja" : "/panel/caja?periodo=" + id}
        aria-current={period === id ? "page" : undefined}
        className={cn("flex min-h-11 min-w-0 items-center justify-center rounded-xl px-2 text-center text-sm font-semibold transition-colors motion-reduce:transition-none sm:px-5",
          period === id ? "bg-gold text-on-gold shadow-sm" : "text-dark-muted hover:bg-dark-canvas hover:text-on-dark-canvas")}>
        {label}
      </Link>)}
    </nav>
    <form action="/api/panel/caja/export" method="get" className="flex min-w-0 flex-wrap items-center gap-2">
      <input type="month" aria-label="Mes del reporte" name="month" required defaultValue={month}
        className="min-h-11 min-w-0 max-w-full flex-1 rounded-xl border border-dark-outline bg-dark-elevated px-2 text-sm [color-scheme:dark] sm:flex-none" />
      <button className="min-h-11 rounded-xl bg-gold px-3 text-sm font-semibold text-on-gold focus-visible:outline-2 focus-visible:outline-gold">Exportar Excel</button>
    </form>
    </div>
  </header>;
}
