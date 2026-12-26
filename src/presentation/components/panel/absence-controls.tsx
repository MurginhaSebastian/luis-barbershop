"use client";

import { CapacityControls } from "./capacity-controls";
import { MeridiemTimeInput } from "./meridiem-time-input";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { shopDateOf } from "@/core/scheduling/availability";
import type { AbsenceInput } from "@/core/scheduling/absence";
import type { AbsenceConflict } from "@/application/ports/repositories/absence-repository";
import { FormDialog } from "./catalog-grid";

const field = "min-h-10 w-full rounded border border-border bg-card px-3 text-foreground";
const button = "inline-flex min-h-10 items-center rounded-lg border border-border bg-card px-3 font-semibold text-foreground disabled:opacity-50";

async function request(command: object): Promise<{ conflicts?: AbsenceConflict[] }> {
  const response = await fetch("/api/panel/absences", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "No se pudo actualizar el bloqueo.");
  return data;
}

export function AbsenceForm({ professionals, today, initialStaff, quick, keepOpen, onClose }: {
  professionals: { id: string; name: string }[]; today: string; initialStaff?: string; quick?: boolean; keepOpen?: boolean; onClose: () => void;
}) {
  const router = useRouter();
  const [input, setInput] = useState<AbsenceInput | null>(null);
  const [affected, setAffected] = useState<AbsenceConflict[]>([]);
  const [partial, setPartial] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const lock = useRef(false);

  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : "No se pudo actualizar el bloqueo."); }
    finally { lock.current = false; setBusy(false); }
  }

  async function save(value: AbsenceInput, acknowledgedIds: string[]) {
    const result = await request({ action: "confirm", input: value, acknowledgedIds });
    if (result.conflicts?.length) { setInput(value); setAffected(result.conflicts); return; }
    router.refresh();
    if (keepOpen) setSaved(true); else onClose();
  }

  async function inspect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const value: AbsenceInput = {
      barberId: quick ? initialStaff ?? null : (fields.get("barberId") as string) || null,
      from: (fields.get("from") as string) || today,
      to: (fields.get("to") as string) || today,
      reason: (fields.get("reason") as string) || "Permiso",
      ...(partial && { fromTime: fields.get("fromTime") as string, toTime: fields.get("toTime") as string }),
      quick,
    };
    await run(async () => {
      const result = await request({ action: "inspect", input: value });
      if (!result.conflicts?.length) await save(value, []);
      else { setInput(value); setAffected(result.conflicts); }
    });
  }

  async function move(conflict: AbsenceConflict, target: string) {
    await run(async () => {
      const result = await request({ action: "reassign", input, id: conflict.id, kind: conflict.kind, target });
      setAffected(result.conflicts ?? []);
      router.refresh();
    });
  }

  return <div role="form" aria-label="Añadir bloqueo" className="space-y-4 rounded-xl border border-border bg-card p-5 text-foreground">
    <h3 className="font-headline text-lg">{quick ? "Marcar ausente hoy" : "Nuevo bloqueo"}</h3>
    {saved ? <p role="status">Bloqueo añadido.</p> : input ? <div className="space-y-3">
      <p role="status">{affected.length ? `${affected.length} citas o personas en espera afectadas. Reasigna o avisa antes de confirmar.` : "Todos los conflictos se han gestionado."}</p>
      <ul className="space-y-3">
        {affected.map((c) => <li key={c.id} className="space-y-2 rounded border border-border p-3">
          <p className="font-semibold">{c.name} · {c.start ? new Date(c.start).toLocaleString("es-PE", { timeZone: "America/Lima", dateStyle: "short", timeStyle: "short" }) : "En espera"}</p>
          {c.phone && <a className="underline" href={`https://wa.me/${c.phone.replace(/\D/g, "")}`} target="_blank" rel="noopener noreferrer">Avisar por WhatsApp</a>}
          <div className="flex flex-wrap gap-2">
            {c.alternatives.map((a) => <button type="button" key={a.id} className={button} disabled={busy} onClick={() => void move(c, a.id)}>Reasignar a {a.name}</button>)}
          </div>
        </li>)}
      </ul>
      {affected.length > 0 && <p className="text-sm">Las citas sin reasignar seguirán en la agenda y requieren aviso manual.</p>}
      <button type="button" className={button} disabled={busy} onClick={() => void run(() => save(input, affected.map((c) => c.id)))}>Confirmar bloqueo</button>
    </div> : <form className="space-y-3" onSubmit={(event) => void inspect(event)}>
      {quick ? <p>La silla de {professionals.find((p) => p.id === initialStaff)?.name} quedará cerrada hasta mañana.</p> : <>
        <label className="block">Quién<select className={field} name="barberId" defaultValue={initialStaff ?? ""}>
          <option value="">Toda la barbería</option>
          {professionals.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select></label>
        <div className="grid grid-cols-2 gap-3">
          <label>Desde<input className={field} name="from" type="date" defaultValue={today} min={today} required /></label>
          <label>Hasta<input className={field} name="to" type="date" defaultValue={today} min={today} required /></label>
        </div>
        <label className="flex gap-2"><input type="checkbox" checked={partial} onChange={(e) => setPartial(e.target.checked)} />Solo unas horas</label>
        {partial && <div className="grid gap-3 sm:grid-cols-2">
          <div><span>Hora de inicio</span><MeridiemTimeInput label="Hora de inicio" className={field} name="fromTime" required /></div>
          <div><span>Hora de fin</span><MeridiemTimeInput label="Hora de fin" className={field} name="toTime" required /></div>
        </div>}
        <label className="block">Motivo<input className={field} name="reason" defaultValue="Permiso" list="absence-reasons" maxLength={120} /></label>
        <datalist id="absence-reasons"><option value="Permiso" /><option value="Vacaciones" /><option value="Cierre anticipado" /></datalist>
      </>}
      <button type="submit" className={button} disabled={busy}>{quick ? "Revisar ausencia" : "Añadir bloqueo"}</button>
    </form>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <button type="button" className={button} disabled={busy} onClick={onClose}>Cerrar</button>
  </div>;
}

export function AbsenceControls({ staffId, name, absenceId, paused = false, expanded = false, globalPaused = false }: { staffId: string; name: string; absenceId: string | null; paused?: boolean; expanded?: boolean; globalPaused?: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<"quick" | "permit" | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function reactivate() {
    setBusy(true);
    setError("");
    try { await request({ action: "reactivate", staffId }); router.refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "No se pudo reactivar."); }
    finally { setBusy(false); }
  }
  const controls = <div className="flex flex-wrap gap-2 py-2">
    {absenceId ? <button type="button" className={button} disabled={busy} onClick={() => void reactivate()}>Reactivar hoy</button>
      : <button type="button" className={button} onClick={() => setMode("quick")}>Marcar ausente hoy</button>}
    <button type="button" className={button} onClick={() => setMode("permit")}>Programar permiso</button>
    <CapacityControls staffId={globalPaused ? null : staffId} paused={paused} />
  </div>;
  return <div className="space-y-2">
    {expanded ? <section aria-label="Disponibilidad y cupo de hoy" className="border-t border-border pt-3">
      <h3 className="font-semibold">Disponibilidad y cupo de hoy</h3>
      <p className="mt-2 text-sm font-semibold">{absenceId ? "Ausente hoy" : paused ? "Nuevos cortes pausados" : "Disponible hoy"}</p>
      {globalPaused && <p className="text-sm text-muted-foreground">Todo el local tiene los nuevos cortes pausados.</p>}
      <p className="text-sm text-muted-foreground">Pausar nuevos cortes conserva las atenciones existentes. La ausencia bloquea la disponibilidad del profesional.</p>
      {controls}
    </section> : <details>
      <summary className="cursor-pointer text-sm font-semibold" aria-label={`Opciones de ausencia de ${name}`}>Opciones</summary>
      {controls}
    </details>}
    {error && <p role="alert">{error}</p>}
    <FormDialog open={mode !== null} onClose={() => setMode(null)}>
      {mode && <AbsenceForm professionals={[{ id: staffId, name }]} initialStaff={staffId} today={shopDateOf(new Date())} quick={mode === "quick"} onClose={() => setMode(null)} />}
    </FormDialog>
  </div>;
}
