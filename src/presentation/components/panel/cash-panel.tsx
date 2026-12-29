"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { BillingCommand } from "@/application/use-cases/billing/contracts";
import { STAFF_AREA_LABEL } from "@/core/entities/staff-access";
import { formatPrice, formatTime12 } from "@/presentation/lib/format";
import { methodLabels, moneyToCents, sendBilling, type CashView, type ShortReview } from "./billing-model";

const input = "min-h-11 min-w-0 w-full rounded-lg border border-dark-outline bg-dark-canvas px-3 text-on-dark-canvas focus-visible:outline-2 focus-visible:outline-gold";
const primary = "min-h-11 rounded-lg bg-gold px-4 py-2 font-semibold text-on-gold disabled:opacity-50";
const secondary = "min-h-11 rounded-lg border border-dark-outline px-3 text-sm font-semibold disabled:opacity-50";

export function CashPanel({ cash, reviews }: { cash: CashView | null; reviews: ShortReview[] }) {
  const router = useRouter();
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [counted, setCounted] = useState("");
  const open = cash?.status === "OPEN";
  const report = cash?.report;
  let difference: number | null = null;
  if (open && report && counted.trim()) {
    try { difference = moneyToCents(counted) - report.expectedCents; } catch { /* El formulario valida al enviar. */ }
  }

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

  return <section aria-labelledby="cash-title" className="space-y-4 rounded-xl border border-dark-outline bg-dark-elevated p-4 sm:p-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 id="cash-title" className="font-headline text-2xl">Caja y pendientes</h2><p className="text-sm text-dark-muted">Una caja para Barbería y Spa.</p></div>
      <span className={`rounded-full px-3 py-1 text-xs font-semibold ${open ? "bg-emerald-400/15 text-emerald-200" : "bg-dark-canvas text-dark-muted"}`}>{open ? "Caja abierta" : "Caja cerrada"}</span>
    </header>
    {!open && <form id="abrir-caja" className="flex flex-wrap items-end gap-3 rounded-lg border border-dark-outline p-3" onSubmit={event => {
      event.preventDefault();
      const form = event.currentTarget, data = new FormData(form);
      void execute(() => ({ type: "open", openingCents: moneyToCents(String(data.get("opening"))) }), "Caja abierta.", form);
    }}>
      <label className="min-w-40 flex-1 text-sm">Sencillo inicial (S/)<input name="opening" className={input + " mt-1"} inputMode="decimal" required placeholder="0.00" /></label>
      <button className={primary} disabled={busy}>Abrir caja</button>
    </form>}
    {report && <>
      {!open && <h3 className="text-sm font-semibold text-dark-muted">Último cierre</h3>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {([["Yape", report.totals.YAPE], ["Transferencia", report.totals.TRANSFER], ["Efectivo verificado", report.totals.CASH], ["Efectivo esperado", report.expectedCents]] as const).map(([label, cents]) =>
          <div key={label} className="min-w-0 rounded-lg border border-dark-outline bg-dark-canvas p-3"><p className="text-xs text-dark-muted">{label}</p><p className="mt-1 break-words text-lg font-semibold tabular-nums text-gold">{formatPrice(cents)}</p></div>)}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-dark-muted"><span>Sencillo: {formatPrice(report.openingCents)}</span><span>Egresos: {formatPrice(report.expensesCents)}</span><span>Disputado: {formatPrice(report.disputedCents)}</span></div>
      <div className="overflow-x-auto rounded-lg border border-dark-outline">
        <table className="w-full min-w-[290px] text-left text-xs sm:text-sm">
          <caption className="p-3 text-left font-semibold">Desglose por área</caption>
          <thead className="bg-dark-canvas text-dark-muted"><tr><th scope="col" className="p-2">Área</th><th scope="col" className="p-2">Yape</th><th scope="col" className="p-2">Transf.</th><th scope="col" className="p-2">Efectivo</th></tr></thead>
          <tbody>{Object.entries(report.byArea).map(([area, totals]) => <tr key={area} className="border-t border-dark-outline"><th scope="row" className="p-2">{STAFF_AREA_LABEL[area as keyof typeof STAFF_AREA_LABEL]}</th><td className="p-2 tabular-nums">{formatPrice(totals.YAPE)}</td><td className="p-2 tabular-nums">{formatPrice(totals.TRANSFER)}</td><td className="p-2 tabular-nums">{formatPrice(totals.CASH)}</td></tr>)}</tbody>
        </table>
      </div>
      {report.byStaff.length > 0 && <details className="text-sm"><summary className="cursor-pointer py-2 font-semibold">Desglose por profesional</summary><ul className="space-y-1">{report.byStaff.map(person => <li key={person.staffId + person.area}>{person.staffName} · {formatPrice(person.totals.CASH + person.totals.YAPE + person.totals.TRANSFER)}</li>)}</ul></details>}
      {!open && <div className="flex flex-wrap gap-5 text-sm"><span>Contado: <strong>{formatPrice(report.countedCents)}</strong></span><span>Diferencia: <strong>{formatPrice(report.differenceCents)}</strong></span></div>}
    </>}
    {open && cash && <div className="grid gap-3 lg:grid-cols-2">
      <form id="egresos" className="space-y-2 rounded-lg border border-dark-outline p-3" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget, data = new FormData(form);
        void execute(() => ({ type: "expense", expenseCents: moneyToCents(String(data.get("expense"))), reason: String(data.get("reason")).trim() }), "Egreso registrado.", form);
      }}>
        <h3 className="font-semibold">Registrar egreso</h3>
        <label className="block text-sm">Importe (S/)<input name="expense" inputMode="decimal" required className={input + " mt-1"} /></label>
        <label className="block text-sm">Motivo<input name="reason" required maxLength={500} className={input + " mt-1"} /></label>
        <button className={secondary} disabled={busy}>Registrar egreso</button>
      </form>
      <form id="cuadre" className="space-y-2 rounded-lg border border-dark-outline p-3" onSubmit={event => {
        event.preventDefault();
        void execute(() => ({ type: "close", countedCents: moneyToCents(counted) }), "Caja cerrada.");
      }}>
        <h3 className="font-semibold">Cerrar caja</h3>
        <label className="block text-sm">Efectivo contado (S/)<input value={counted} onChange={event => setCounted(event.target.value)} inputMode="decimal" required className={input + " mt-1"} /></label>
        <p className="text-sm text-dark-muted">Diferencia: {difference === null ? "Por contar" : formatPrice(difference)}</p>
        {cash.pending.length > 0 && <p className="text-sm text-amber-200">Revisa los cobros pendientes antes de cerrar.</p>}
        <button className={primary} disabled={busy || cash.pending.length > 0}>Cerrar caja</button>
      </form>
    </div>}
    <section aria-labelledby="pending-payments" className="space-y-3 border-t border-dark-outline pt-3">
      <h3 id="pending-payments" className="font-headline text-lg">Cobros pendientes ({cash?.pending.length ?? 0})</h3>
      {!cash?.pending.length && <p className="text-sm text-dark-muted">Sin cobros pendientes de validación.</p>}
      {cash?.pending.map(payment => <article key={payment.id} className="space-y-2 rounded-lg border border-dark-outline p-3">
        <div className="flex justify-between gap-3"><div><p className="font-semibold">{payment.serviceNameSnapshot}</p><p className="text-xs text-dark-muted">{payment.staffName} · {STAFF_AREA_LABEL[payment.area]} · {methodLabels[payment.method]}</p></div><strong className="shrink-0 text-gold">{formatPrice(payment.amountCents)}</strong></div>
        <button type="button" className={primary} disabled={busy} onClick={() => void execute(() => ({ type: "validate", paymentId: payment.id, decision: "approve" }), "Cobro aprobado.")}>Aprobar</button>
        <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
          event.preventDefault();
          const form = event.currentTarget, data = new FormData(form);
          void execute(() => ({ type: "validate", paymentId: payment.id, decision: "dispute", reason: String(data.get("reason")).trim() }), "Cobro disputado.", form);
        }}>
          <label className="min-w-40 flex-1 text-xs text-dark-muted">Motivo de disputa<input name="reason" required maxLength={500} className={input + " mt-1"} /></label>
          <button className={secondary + " text-red-200"} disabled={busy}>Disputar</button>
        </form>
      </article>)}
    </section>
    <section aria-labelledby="short-reviews" className="space-y-2 border-t border-dark-outline pt-3">
      <h3 id="short-reviews" className="font-headline text-lg">Alertas de duración ({reviews.length})</h3>
      {!reviews.length && <p className="text-sm text-dark-muted">Sin alertas pendientes.</p>}
      {reviews.map(review => <div key={review.appointmentId + review.eventAt} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 p-3">
        <div><p className="font-semibold">{review.professional} · {review.client}</p><p className="text-xs text-amber-200">Duración corta · {formatTime12(review.eventAt)}</p></div>
        <button type="button" className={secondary} disabled={busy} onClick={() => void execute(() => ({ type: "reviewShortDuration", appointmentId: review.appointmentId, eventAt: review.eventAt }), "Alerta revisada.")}>Marcar revisada</button>
      </div>)}
    </section>
    {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
    {notice && <p role="status" className="text-sm text-gold">{notice}</p>}
  </section>;
}
