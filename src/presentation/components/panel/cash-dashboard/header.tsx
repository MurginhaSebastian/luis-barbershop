import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, ChevronRight, Wallet } from "lucide-react";
import type { CashPeriod } from "@/application/use-cases/billing/cash-bi";
import { formatLongDate, formatTime12 } from "@/presentation/lib/format";
import { cn } from "@/presentation/lib/utils";

const periods: { id: CashPeriod; label: string }[] = [
  { id: "session", label: "Sesión actual" },
  { id: "7d", label: "7 días" },
  { id: "30d", label: "30 días" },
  { id: "history", label: "Historial" },
];

export function CashHeader({ period, cash }: {
  period: CashPeriod;
  cash: { status: "OPEN" | "CLOSED"; openedAt: string } | null;
}) {
  const open = cash?.status === "OPEN";
  const destination = (anchor: string) => period === "history" ? "/panel/caja#" + anchor : "#" + anchor;
  return <header className="space-y-3 sm:space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
      <div className="min-w-0 space-y-1 sm:space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-heading text-4xl tracking-tight sm:text-5xl">Caja</h1>
          <span className={cn("inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm font-medium",
            open ? "border-emerald-400/25 bg-emerald-400/10 text-emerald-200" : "border-dark-outline bg-dark-elevated text-dark-muted")}>
            <span aria-hidden="true" className={cn("size-2 rounded-full", open ? "bg-emerald-400" : "bg-dark-muted")} />
            {open ? "Abierta" : "Cerrada"}
          </span>
        </div>
        <p className="text-sm text-dark-muted">Barbería y Spa · Caja compartida</p>
        {cash && <p className="text-sm tabular-nums text-dark-muted">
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
        {id === "session" ? <><span className="sm:hidden">Sesión</span><span className="hidden sm:inline">{label}</span></> : label}
      </Link>)}
    </nav>
    <div className="flex flex-wrap gap-2">
      {open ? <>
        <Link href={destination("egresos")} aria-label="Registrar egreso" className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-dark-outline bg-dark-elevated px-4 py-2 text-center text-sm font-semibold hover:border-gold/50 sm:flex-none">
          <ArrowUpRight aria-hidden="true" className="size-4 text-gold" /> <span className="sm:hidden">Egreso</span><span className="hidden sm:inline">Registrar egreso</span>
        </Link>
        <Link href={destination("cuadre")} className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-gold px-4 py-2 text-sm font-semibold text-on-gold hover:brightness-110 sm:flex-none">
          <Wallet aria-hidden="true" className="size-4" /> Cerrar caja
        </Link>
      </> : <Link href={destination("abrir-caja")} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-gold px-4 py-2 text-sm font-semibold text-on-gold hover:brightness-110 sm:w-auto">
        <ArrowDownLeft aria-hidden="true" className="size-4" /> Abrir caja
      </Link>}
    </div>
    </div>
  </header>;
}
