"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { BillingCommand } from "@/application/use-cases/billing/contracts";
import { shopDateOf } from "@/core/scheduling/availability";
import { STAFF_AREA_LABEL } from "@/core/entities/staff-access";
import { formatPrice, formatTime12 } from "@/presentation/lib/format";
import { methodLabels, moneyToCents, sendBilling, shortReviewTitle, type CashInconsistencies, type DisputablePayment, type CashView, type ShortReview } from "./billing-model";
import { bentoCard, differenceLabel, differenceTone } from "./cash-dashboard/kpis";
import { cn } from "@/presentation/lib/utils";
import { CASH_TOLERANCE_CENTS, requiresDifferenceReason } from "@/core/cash-reconciliation";

const input = "min-h-11 min-w-0 w-full rounded-xl border border-dark-outline bg-dark-canvas px-3 text-on-dark-canvas focus-visible:outline-2 focus-visible:outline-gold";
const primary = "min-h-11 w-full rounded-xl bg-gold px-4 py-2 font-semibold text-on-gold disabled:opacity-50 sm:w-auto";
const secondary = "min-h-11 rounded-xl border border-dark-outline px-4 text-sm font-semibold disabled:opacity-50 hover:border-gold/50";

export function CashPanel({ cash, reviews, disputable, inconsistencies }: { cash: CashView | null; reviews: ShortReview[]; disputable: DisputablePayment[]; inconsistencies: CashInconsistencies }) {
  const router = useRouter();
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [counted, setCounted] = useState("");
  const open = cash?.status === "OPEN";
  const report = cash?.report;
  let difference: number | null = !open && report ? report.differenceCents : null;
  if (open && report && counted.trim()) {
    try { difference = moneyToCents(counted) - report.expectedCents; } catch { /* El formulario valida al enviar. */ }
  }
  const reasonRequired = difference !== null && requiresDifferenceReason(difference);

  async function execute(command: () => BillingCommand, success: string, form?: HTMLFormElement) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true); setError(""); setNotice("");
    try {
      await sendBilling(command());
      form?.reset();
      setNotice(success);
      router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo actualizar la caja."); }
    finally { locked.current = false; setBusy(false); }
  }

  return <section aria-labelledby="cash-title" className="min-w-0 space-y-3">
    <header className="flex flex-wrap items-center justify-between gap-3 pt-2">
      <h2 id="cash-title" className="font-headline text-2xl">Operación y cuadre</h2>
      <span className="text-sm font-medium text-dark-muted">{open ? "Sesión abierta" : cash ? "Última sesión cerrada" : "Sin sesión"}</span>
    </header>
    <div aria-live="polite" className="space-y-1">
      {error && <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-gold/30 bg-gold/10 p-3 text-sm text-gold">{notice}</p>}
    </div>
    {!open && <form id="abrir-caja" className={bentoCard + " flex scroll-mt-24 flex-wrap items-end gap-3"} onSubmit={event => {
      event.preventDefault();
      const form = event.currentTarget, data = new FormData(form);
      void execute(() => ({ type: "open", openingCents: moneyToCents(String(data.get("opening"))) }), "Caja abierta.", form);
    }}>
      <div className="w-full"><h3 className="font-headline text-xl">Abrir caja compartida</h3><p className="text-sm text-dark-muted">Registra el sencillo físico de la nueva sesión.</p></div>
      <label className="min-w-0 flex-1 text-sm">Sencillo inicial (S/)<input name="opening" className={input + " mt-1"} inputMode="decimal" required placeholder="0.00" /></label>
      <button className={primary} disabled={busy}>Abrir caja</button>
    </form>}
    <div className="grid min-w-0 items-start gap-3 xl:grid-cols-2">
      <section aria-labelledby="pending-payments-title" id="pending-payments" className={bentoCard + " scroll-mt-24 space-y-4"}>
        <header className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="pending-payments-title" className="font-headline text-xl">Cobros pendientes</h3>
          <span className="rounded-full bg-amber-400/10 px-3 py-1 text-sm font-semibold tabular-nums text-amber-200">{cash?.pending.length ?? 0}</span>
        </header>
        {!cash?.pending.length && <p className="rounded-2xl bg-dark-canvas p-4 text-sm text-dark-muted">Sin cobros pendientes de validación.</p>}
        {cash?.pending.map(payment => <article key={payment.id} className="min-w-0 space-y-3 rounded-2xl border border-dark-outline bg-dark-canvas p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1"><p className="break-words font-semibold">{payment.serviceNameSnapshot}</p>
              <p className="mt-1 break-words text-sm text-dark-muted">{payment.staffName} · {STAFF_AREA_LABEL[payment.area]} · {methodLabels[payment.method]}</p></div>
            <strong className="text-xl font-semibold tabular-nums text-gold">{formatPrice(payment.amountCents)}</strong>
          </div>
          <button type="button" className={primary} disabled={busy} onClick={() => void execute(() => ({ type: "validate", paymentId: payment.id, decision: "approve" }), "Cobro aprobado.")}>Aprobar</button>
          <details>
            <summary className="cursor-pointer py-2 text-sm font-semibold text-red-200">Disputar cobro</summary>
            <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
              event.preventDefault();
              const form = event.currentTarget, data = new FormData(form);
              void execute(() => ({ type: "validate", paymentId: payment.id, decision: "dispute", reason: String(data.get("reason")).trim() }), "Cobro disputado.", form);
            }}>
              <label className="min-w-0 flex-1 text-sm text-dark-muted">Motivo de disputa<input name="reason" required maxLength={500} className={input + " mt-1"} /></label>
              <button className={secondary + " text-red-200"} disabled={busy}>Disputar</button>
            </form>
          </details>
        </article>)}
        <details className="group rounded-xl border border-dark-outline bg-dark-canvas p-3">
          <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-lg font-semibold focus-visible:outline-2 focus-visible:outline-gold">
            Cobros verificados ({disputable.length}) <span aria-hidden className="text-gold group-open:rotate-180">⌄</span>
          </summary>
          {!disputable.length && <p className="text-sm text-dark-muted">No hay cobros verificados en este periodo.</p>}
          <div className="max-h-[28rem] space-y-2 overflow-y-auto">
            {disputable.map(payment => <article key={payment.id} className="space-y-2 rounded-lg border border-dark-outline p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1"><p className="break-words font-semibold">{payment.serviceNameSnapshot}</p>
                  <p className="text-sm text-dark-muted">{payment.staffName} · {STAFF_AREA_LABEL[payment.area]} · {methodLabels[payment.method]}</p>
                  <p className="text-sm text-dark-muted">{shopDateOf(new Date(payment.createdAt))} · {formatTime12(payment.createdAt)}</p></div>
                <strong className="text-gold tabular-nums">{formatPrice(payment.amountCents)}</strong>
              </div>
              <details>
                <summary className="flex min-h-11 cursor-pointer items-center rounded-lg text-sm font-semibold text-red-200 focus-visible:outline-2 focus-visible:outline-gold">Disputar cobro</summary>
                <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
                  event.preventDefault();
                  const form = event.currentTarget, data = new FormData(form);
                  void execute(() => ({ type: "validate", paymentId: payment.id, decision: "dispute", reason: String(data.get("reason")).trim() }), "Cobro disputado.", form);
                }}>
                  <label className="min-w-0 flex-1 text-sm text-dark-muted">Motivo de disputa<input name="reason" required maxLength={500} className={input + " mt-1"} /></label>
                  <button className={secondary + " text-red-200"} disabled={busy}>Disputar</button>
                </form>
              </details>
            </article>)}
          </div>
        </details>
        <section aria-labelledby="short-reviews" className="space-y-2 border-t border-dark-outline pt-4">
          <h3 id="short-reviews" className="font-headline text-lg">Alertas de duración <span className="tabular-nums text-amber-200">({reviews.length})</span></h3>
          {!reviews.length && <p className="text-sm text-dark-muted">Sin alertas pendientes.</p>}
          {reviews.map(review => <div key={review.appointmentId + review.eventAt} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 p-3">
            <div className="min-w-0 flex-1"><p className="break-words font-semibold">{shortReviewTitle(review)}</p>
              <p className="text-sm tabular-nums text-amber-200">Duración corta · {formatTime12(review.eventAt)}</p></div>
            <button type="button" className={secondary} disabled={busy} onClick={() => void execute(() => ({ type: "reviewShortDuration", appointmentId: review.appointmentId, eventAt: review.eventAt }), "Alerta revisada.")}>Marcar revisada</button>
          </div>)}
        </section>
      </section>
      <div className="min-w-0 space-y-3">
        <section id="egresos" aria-labelledby="expense-title" className={bentoCard + " scroll-mt-24 space-y-4"}>
          <header className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="expense-title" className="font-headline text-xl">Egresos recientes</h3>
            <span className="text-xl font-semibold tabular-nums text-gold">{formatPrice(report?.expensesCents ?? 0)}</span>
          </header>
          {cash?.expenses.length ? <ul className="divide-y divide-dark-outline">
            {cash.expenses.slice(0, 5).map(expense => <li key={expense.id} className="flex flex-wrap items-start justify-between gap-3 py-2">
              <div className="min-w-0"><p className="break-words font-medium">{expense.description}</p><p className="text-sm tabular-nums text-dark-muted">{formatTime12(expense.createdAt)} · {expense.staffName}</p></div>
              <p className="font-semibold tabular-nums">{formatPrice(expense.amountCents)}</p>
            </li>)}
          </ul> : <p className="text-sm text-dark-muted">No hay egresos en la sesión.</p>}
          {open && <form className="space-y-3 border-t border-dark-outline pt-4" onSubmit={event => {
            event.preventDefault();
            const form = event.currentTarget, data = new FormData(form);
            void execute(() => ({ type: "expense", expenseCents: moneyToCents(String(data.get("expense"))), reason: String(data.get("reason")).trim() }), "Egreso registrado.", form);
          }}>
            <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
              <label className="block min-w-0 text-sm">Importe (S/)<input name="expense" inputMode="decimal" required className={input + " mt-1"} /></label>
              <label className="block min-w-0 text-sm">Motivo<input name="reason" required maxLength={500} className={input + " mt-1"} /></label>
            </div>
            <button className={primary} disabled={busy}>Registrar egreso</button>
          </form>}
        </section>
        <section id="cuadre" aria-labelledby="reconcile-title" className={bentoCard + " scroll-mt-24 space-y-4 border-gold/30"}>
          <header><h3 id="reconcile-title" className="font-headline text-xl">Cierre de caja</h3><p className="text-sm text-dark-muted">Conciliación del efectivo físico</p></header>
          <div className="flex flex-wrap items-center gap-2" aria-label="Inconsistencias de caja">
            {([
              ["Pendientes", inconsistencies.pending], ["Disputados", inconsistencies.disputed],
              ["Alertas duración", inconsistencies.durationAlerts], ["Sin servicio", inconsistencies.withoutService],
            ] as const).filter(([, total]) => total > 0).map(([label, total]) =>
              <span key={label} className="rounded-full border border-amber-500/30 bg-amber-400/5 px-3 py-1 text-xs tabular-nums text-amber-200">{label}: {total}</span>)}
            {Object.values(inconsistencies).every(total => total === 0) && <span className="rounded-full border border-emerald-400/25 px-3 py-1 text-xs text-emerald-200">Sin inconsistencias</span>}
          </div>
          {report ? <>
            <div className="rounded-2xl bg-dark-canvas p-4">
              <p className="text-sm font-medium text-dark-muted">Esperado</p>
              <p className="mt-1 break-words text-4xl font-semibold tracking-tight tabular-nums text-gold">{formatPrice(report.expectedCents)}</p>
              {open && <p className="mt-2 text-sm tabular-nums text-dark-muted">Inicial {formatPrice(report.openingCents)} + efectivo {formatPrice(report.totals.CASH)} − egresos {formatPrice(report.expensesCents)}</p>}
            </div>
            {open && cash ? <form className="space-y-4" onSubmit={event => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              void execute(() => ({ type: "close", countedCents: moneyToCents(counted), ...(reasonRequired && { differenceReason: String(data.get("differenceReason") ?? "").trim() }) }), "Caja cerrada.");
            }}>
              <label className="block text-sm">Efectivo contado (S/)<input value={counted} onChange={event => setCounted(event.target.value)} inputMode="decimal" required placeholder="0.00" className={input + " mt-2 h-16 text-3xl font-semibold tabular-nums"} /></label>
              <div aria-live="polite" className="rounded-2xl border border-dark-outline p-4">
                <p className="text-sm text-dark-muted">Diferencia</p>
                <p className={cn("mt-1 break-words text-4xl font-semibold tracking-tight tabular-nums", difference === null ? "text-dark-muted" : differenceTone(difference))}>
                  {difference === null ? "—" : formatPrice(difference)}
                </p>
                <p className="mt-2 text-sm text-dark-muted">{difference === null ? "Escribe el efectivo contado" : differenceLabel(difference)}</p>
                <p className="mt-1 text-xs text-dark-muted">Tolerancia: ± {formatPrice(CASH_TOLERANCE_CENTS)} · Motivo obligatorio fuera de tolerancia</p>
              </div>
              {reasonRequired && <label className="block text-sm">Motivo del descuadre<input name="differenceReason" required maxLength={200} className={input + " mt-1"} /></label>}
              {cash.pending.length > 0 && <div className="space-y-2 rounded-xl border border-amber-500/25 bg-amber-400/5 p-3 text-sm text-amber-200">
                <p>Revisa los cobros pendientes antes de cerrar.</p>
                <a href="#pending-payments" className="inline-flex min-h-11 items-center rounded-lg border border-amber-500/40 px-3 font-semibold hover:bg-amber-400/10">
                  Ver {cash.pending.length} {cash.pending.length === 1 ? "cobro pendiente" : "cobros pendientes"}
                </a>
              </div>}
              <button className={primary + " sm:w-full"} disabled={busy || cash.pending.length > 0}>Cerrar caja</button>
            </form> : <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-dark-outline p-4"><p className="text-sm text-dark-muted">Contado</p><p className="mt-1 break-words text-3xl font-semibold tabular-nums">{formatPrice(report.countedCents)}</p></div>
              <div className="rounded-2xl border border-dark-outline p-4"><p className="text-sm text-dark-muted">{differenceLabel(report.differenceCents)}</p><p className={cn("mt-1 break-words text-3xl font-semibold tabular-nums", differenceTone(report.differenceCents))}>{formatPrice(report.differenceCents)}</p></div>
            </div>}
          </> : <p className="text-sm text-dark-muted">Abre una caja para iniciar el cuadre.</p>}
        </section>
      </div>
    </div>
  </section>;
}
