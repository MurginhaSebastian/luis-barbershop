"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { MeridiemTimeInput } from "./meridiem-time-input";

export function CapacityControls({ staffId, paused }: { staffId: string | null; paused: boolean }) {
  const router = useRouter();
  const [show, setShow] = useState(false);
  const [partial, setPartial] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(data: object) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/panel/capacity", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "No se pudo modificar el cupo.");
      setShow(false);
      router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo modificar el cupo."); }
    finally { setBusy(false); }
  }
  const button = "min-h-10 rounded-lg border border-current px-3 py-1 text-sm font-semibold disabled:opacity-50";
  return <div className="space-y-2">
    {paused ? <button type="button" className={button} disabled={busy} onClick={() => void save({ action: "resume", staffId })}>Reanudar cortes</button>
      : <button type="button" className={button} disabled={busy} onClick={() => setShow(!show)}>Pausar nuevos cortes</button>}
    {show && <form className="space-y-2 rounded-lg border border-current/30 p-3" onSubmit={(event) => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      void save({ action: "pause", staffId, ...(partial && { fromTime: fields.get("fromTime"), toTime: fields.get("toTime") }) });
    }}>
      <p className="text-sm">{staffId ? "Esta silla" : "Todo el local"} · resto del día</p>
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={partial} onChange={(event) => setPartial(event.target.checked)} /> Franja horaria</label>
      {partial && <div className="grid gap-2 text-sm">{[["Desde", "fromTime"], ["Hasta", "toTime"]].map(([label, name]) => <div key={name}><span>{label}</span><MeridiemTimeInput label={label} name={name} required className="min-h-9 rounded border border-current bg-transparent p-1" /></div>)}</div>}
      <button type="submit" disabled={busy} className={button}>Confirmar pausa</button>
    </form>}
    {error && <p role="alert" className="text-sm">{error}</p>}
  </div>;
}
