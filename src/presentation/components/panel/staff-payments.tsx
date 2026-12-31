"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { formatPrice } from "@/presentation/lib/format";
import { FormDialog } from "./catalog-grid";
import { methodLabels, sendBilling, type PaymentMethod } from "./billing-model";
import type { OwnPayment, PaymentQuote, UnpaidTurn } from "@/application/use-cases/billing/read-models";

const control = "min-h-11 rounded-lg border border-dark-outline px-3 text-sm font-semibold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-gold";

export function PaymentModal({ appointmentId, onClose, onPaid }: { appointmentId: string | null; onClose: () => void; onPaid: () => void }) {
  return <FormDialog open={appointmentId !== null} onClose={onClose}>
    {appointmentId && <PaymentChoices key={appointmentId} appointmentId={appointmentId} onClose={onClose} onPaid={onPaid} />}
  </FormDialog>;
}

function PaymentChoices({ appointmentId, onClose, onPaid }: { appointmentId: string; onClose: () => void; onPaid: () => void }) {
  const router = useRouter();
  const [quote, setQuote] = useState<PaymentQuote | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const locked = useRef(false);
  useEffect(() => {
    const abort = new AbortController();
    fetch("/api/panel/caja?appointmentId=" + encodeURIComponent(appointmentId), { signal: abort.signal, cache: "no-store" })
      .then(async response => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "No se pudo consultar el precio.");
        setQuote(body);
      }).catch(cause => {
        if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : "No se pudo consultar el precio.");
      });
    return () => abort.abort();
  }, [appointmentId, attempt]);

  async function collect(method: PaymentMethod) {
    if (locked.current || !quote) return;
    locked.current = true; setBusy(true); setError("");
    try {
      await sendBilling({ type: "collect", appointmentId, method });
      onPaid();
      router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo cobrar."); }
    finally { locked.current = false; setBusy(false); }
  }

  return <div className="space-y-4 rounded-xl border border-gold/40 bg-dark-elevated p-4 text-on-dark-elevated sm:p-5">
    <header className="flex items-center justify-between gap-3"><div><h3 className="font-headline text-xl">Registrar cobro</h3><p className="text-sm text-dark-muted">Elige cómo pagó el cliente.</p></div><button type="button" className={control} disabled={busy} onClick={onClose}>Después</button></header>
    {quote ? <>
      <div className="space-y-2 rounded-lg border border-dark-outline bg-dark-canvas p-3">
        {quote.lines.map((line, index) => <div key={index} className="flex justify-between gap-2 text-sm"><span>{line.name}</span><span className="shrink-0 tabular-nums">{formatPrice(line.amountCents)}</span></div>)}
        <div className="flex justify-between gap-2 border-t border-dark-outline pt-2"><span className="text-sm text-dark-muted">Precio oficial</span><strong className="text-xl tabular-nums text-gold">{formatPrice(quote.totalCents)}</strong></div>
      </div>
      <div className="grid gap-2">
        {(Object.entries(methodLabels) as [PaymentMethod, string][]).map(([method, label]) => <button type="button" key={method}
          disabled={busy} onClick={() => void collect(method)} className="min-h-14 w-full rounded-lg border border-gold/50 bg-gold/10 px-3 py-2 text-base font-semibold text-gold hover:bg-gold hover:text-on-gold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-gold">
          {label}
        </button>)}
      </div>
    </> : !error && <p role="status" className="text-sm text-dark-muted">Consultando precio oficial…</p>}
    {busy && <p role="status" className="text-sm">Registrando cobro…</p>}
    {error && <div className="space-y-2"><p role="alert" className="text-sm text-red-200">{error}</p>{!quote && <button type="button" className={control} onClick={() => { setError(""); setAttempt(value => value + 1); }}>Volver a consultar</button>}</div>}
  </div>;
}

export function UnpaidTurns({ turns, owner = false }: { turns: UnpaidTurn[]; owner?: boolean }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  return <section className="space-y-3 min-w-0 rounded-xl border border-dark-outline bg-dark-elevated p-3 sm:p-4" aria-label="Turnos por cobrar">
    <h2 className="font-headline text-lg">Turnos por cobrar ({turns.length})</h2>
    {turns.length === 0 && <p className="text-sm text-dark-muted">No tienes turnos pendientes de cobro.</p>}
    <ul className="divide-y divide-dark-outline">{turns.map(turn => <li key={turn.appointmentId} className="flex flex-wrap items-center justify-between gap-2 py-3">
      <div className="min-w-0"><p className="break-words font-semibold">{turn.customerName || "Sin cliente"}{owner && ` · ${turn.staffName}`}</p><p className="break-words text-sm text-dark-muted">{turn.serviceNames.join(" · ")}</p></div>
      <div className="flex items-center gap-3"><span className="font-semibold tabular-nums text-gold">{formatPrice(turn.totalCents)}</span><button type="button" aria-label={`Cobrar ${turn.customerName || "turno sin cliente"}`} className={control + " border-gold/50 text-gold"} onClick={() => { setNotice(""); setSelected(turn.appointmentId); }}>Cobrar</button></div>
    </li>)}</ul>
    {notice && <p role="status" className="text-sm text-gold">{notice}</p>}
    <PaymentModal appointmentId={selected} onClose={() => setSelected(null)} onPaid={() => { setSelected(null); setNotice(owner ? "Cobro verificado." : "Cobro registrado. Pendiente de validación."); }} />
  </section>;
}

const validationLabels = { PENDING_VALIDATION: "Pendiente de validar", VERIFIED: "Verificado", DISPUTED: "Disputado" };

export function OwnPayments({ payments }: { payments: OwnPayment[] }) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? payments : payments.slice(0, 3);
  return <section className="space-y-3 min-w-0 rounded-xl border border-dark-outline bg-dark-elevated p-3 sm:p-4" aria-label="Mis cobros">
    <h2 className="font-headline text-lg">Mis cobros recientes</h2>
    {!payments.length && <p className="text-sm text-dark-muted">Todavía no has registrado cobros.</p>}
    <ul className="divide-y divide-dark-outline">{visible.map(payment => <CorrectionRow key={payment.id} payment={payment} />)}</ul>
    {payments.length > 3 && <button type="button" aria-expanded={expanded} className={control + " w-full text-gold"} onClick={() => setExpanded(value => !value)}>{expanded ? "Ver menos" : `Ver más (${payments.length - 3})`}</button>}
  </section>;
}

function CorrectionRow({ payment }: { payment: OwnPayment }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const locked = useRef(false);
  async function request(reason: string) {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError("");
    try {
      await sendBilling({ type: "requestCorrection", paymentId: payment.id, reason });
      setMessage("Solicitud registrada."); setOpen(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo solicitar la corrección."); }
    finally { locked.current = false; setBusy(false); }
  }
  return <li className="space-y-2 py-3">
    <div className="flex justify-between gap-3"><div className="min-w-0"><p className="font-semibold break-words">{payment.serviceNameSnapshot}</p><p className="text-sm text-dark-muted">{methodLabels[payment.method]} · {validationLabels[payment.validationStatus]}</p></div><span className="shrink-0 font-semibold text-gold">{formatPrice(payment.amountCents)}</span></div>
    {!open && <button type="button" className="min-h-11 rounded-lg px-2 text-sm font-medium text-gold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-gold" onClick={() => { setMessage(""); setOpen(true); }}>Solicitar corrección</button>}
    {open && <form className="space-y-2" onSubmit={event => {
      event.preventDefault();
      void request(String(new FormData(event.currentTarget).get("reason")).trim());
    }}>
      <label className="block text-sm">Motivo<textarea name="reason" required maxLength={500} rows={2} className="mt-1 min-h-11 w-full rounded-lg border border-dark-outline bg-dark-canvas p-2 focus-visible:outline-2 focus-visible:outline-gold" /></label>
      <div className="flex gap-2"><button type="submit" className={control} disabled={busy}>Enviar solicitud</button><button type="button" className={control} disabled={busy} onClick={() => setOpen(false)}>Cancelar</button></div>
    </form>}
    {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
    {message && <p role="status" className="text-sm text-gold">{message}</p>}
  </li>;
}
