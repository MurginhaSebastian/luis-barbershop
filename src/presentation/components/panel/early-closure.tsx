"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { EarlyClosureStatus } from "@/application/use-cases/agenda/early-closure";

const buttonClass = "inline-flex min-h-11 items-center justify-center rounded-lg border border-amber-600/60 px-3 text-sm font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50";

export function EarlyClosure({ status, owner = false }: { status: EarlyClosureStatus; owner?: boolean }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [pending, setPending] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const response = await fetch("/api/panel/early-closure");
        if (!response.ok) return;
        const latest: EarlyClosureStatus = await response.json();
        if (latest.closed !== status.closed || latest.reopening !== status.reopening) router.refresh();
      } catch {
        // La comprobación transaccional de cada atención sigue aplicándose si se pierde la red.
      }
    };
    const timer = window.setInterval(() => void refresh(), 5_000);
    return () => window.clearInterval(timer);
  }, [router, status.closed, status.reopening]);

  async function act(action: "preview" | "close" | "reopen") {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/panel/early-closure", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "No se pudo actualizar el cierre.");
      if (action === "preview") {
        setPending(result.pending);
      } else {
        dialog.current?.close();
        router.refresh();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo actualizar el cierre.");
    } finally {
      setBusy(false);
    }
  }

  if (!owner && !status.closed) return null;
  return (
    <div className="mb-3 space-y-2">
      {status.closed ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p><strong>Local cerrado por hoy</strong>{status.reopening ? ` · Reabre ${status.reopening}` : ""}</p>
          {owner && <button type="button" className={buttonClass} disabled={busy} onClick={() => void act("reopen")}>Reabrir local</button>}
        </div>
      ) : (
        <div className="flex justify-end">
          <button type="button" className={buttonClass} disabled={busy} onClick={() => {
            setPending(null);
            dialog.current?.showModal();
            void act("preview");
          }}>Cerrar local por hoy</button>
        </div>
      )}
      {owner && <dialog ref={dialog} aria-labelledby={title} className="m-auto w-[min(94vw,30rem)] rounded-xl border border-dark-outline bg-dark-elevated p-5 text-on-dark-elevated backdrop:bg-black/70">
        <h2 id={title} className="font-headline text-xl">Cerrar local por hoy</h2>
        <div className="my-4 space-y-3 text-sm">
          <p>Bloquearás las nuevas reservas y + Al paso hasta la próxima apertura.</p>
          {pending === null && !error && <p role="status">Verificando las citas de hoy…</p>}
          {pending !== null && pending > 0 && <p className="rounded-lg bg-amber-100 p-3 font-medium text-amber-900">Hay {pending} {pending === 1 ? "cita pendiente" : "citas pendientes"} hoy. Cerrar bloqueará nuevas reservas y + Al paso, pero no cancelará esas citas automáticamente.</p>}
          {error && <p role="alert" className="text-red-200">{error}</p>}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" disabled={busy} className="min-h-11 px-3" onClick={() => { dialog.current?.close(); setError(""); }}>Cancelar</button>
          <button type="button" disabled={busy || pending === null} className="min-h-11 rounded-lg bg-amber-300 px-4 font-semibold text-amber-950 disabled:opacity-50" onClick={() => void act("close")}>Confirmar cierre</button>
        </div>
      </dialog>}
      {status.closed && error && <p role="alert" className="text-red-700">{error}</p>}
    </div>
  );
}
