"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import type { StationAppointment } from "@/application/ports/repositories/station-repository";

export function CutCorrection({ appointment, canVoid, light = false }: { appointment: Pick<StationAppointment, "id" | "staffId" | "customerName" | "source">; canVoid: boolean; light?: boolean }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  const [quickReason, setQuickReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  async function save() {
    if (busy) return;
    setBusy(true);
    setStatus("");
    try {
      const note = [quickReason, reason.trim()].filter(Boolean).join(" · ").slice(0, 200);
      const response = await fetch("/api/panel/stations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: canVoid ? "void" : "report-error", staffId: appointment.staffId, appointmentId: appointment.id, reason: note || undefined }) });
      if (!response.ok) throw new Error((await response.json()).error ?? "No se pudo registrar la corrección.");
      dialog.current?.close();
      setStatus(canVoid ? "Atención anulada." : "Error reportado al dueño.");
      router.refresh();
    } catch (error) { setStatus(error instanceof Error ? error.message : "No se pudo registrar la corrección."); }
    finally { setBusy(false); }
  }
  return <div className="space-y-1">
    <button type="button" disabled={busy} className={(light ? "inline-flex min-h-11 items-center gap-1 rounded-lg border border-red-300 px-3 text-sm text-red-800 hover:bg-red-50" : "inline-flex min-h-11 items-center gap-1 rounded-lg border border-dark-outline px-3 text-sm text-red-200 hover:bg-red-950/30") + " focus-visible:outline-2 focus-visible:outline-gold"} onClick={() => { setStatus(""); setReason(""); setQuickReason(""); dialog.current?.showModal(); }}>{canVoid && <Trash2 className="size-4" aria-hidden />}{canVoid ? "Eliminar" : "Reportar error"}</button>
    {status && <p role="status" className="text-xs">{status}</p>}
    <dialog ref={dialog} className="m-auto w-[min(94vw,28rem)] rounded-xl border border-dark-outline bg-dark-elevated p-5 text-on-dark-elevated backdrop:bg-black/70" aria-label={canVoid ? "Anular atención" : "Reportar error"}>
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <h3 className="font-headline text-lg">{canVoid ? "¿Anular atención?" : "Reportar error al dueño"}</h3>
        <p>{appointment.customerName}</p>
        {canVoid && appointment.source !== "WALK_IN" && <p className="rounded border border-amber-500/50 p-2 text-amber-200">Esta atención proviene de una cita agendada. Se anulará la cita y se liberará su horario.</p>}
        {!canVoid && <div className="flex flex-wrap gap-2">{["Me equivoqué de cliente", "Turno duplicado", "Servicio incorrecto", "Otro"].map((value) => <button key={value} type="button" aria-pressed={quickReason === value} className={`min-h-11 rounded-lg border px-3 text-sm ${quickReason === value ? "border-gold text-gold" : "border-dark-outline"}`} onClick={() => setQuickReason(value)}>{value}</button>)}</div>}
        <label className="block text-sm">{canVoid ? "Motivo (opcional)" : "Nota (opcional)"}<textarea maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} className="mt-1 block w-full rounded-lg border border-dark-outline bg-dark-canvas p-2" /></label>
        {status && <p role="alert">{status}</p>}
        <div className="flex justify-end gap-2"><button type="button" onClick={() => dialog.current?.close()} className="min-h-11 px-3">Cancelar</button><button type="submit" disabled={busy} className="min-h-11 rounded-lg bg-gold px-3 font-semibold text-black">{canVoid ? "Confirmar anulación" : "Enviar reporte"}</button></div>
      </form>
    </dialog>
  </div>;
}
