"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import type { WaitingEntry } from "@/core/scheduling/waiting-queue";
import { turnDurationMinutes } from "@/core/scheduling/turn-duration";
import type { StaffArea } from "@/core/entities/staff-access";
import type { StationProfile } from "@/application/ports/repositories/station-repository";

type ServiceOption = { id: string; name: string; durationMinutes: number };

export function QueueControls({ area, staffId, entries, general, services, profiles = [], enabled, occupied, owner = false, allowDelete = true, canSeat = enabled }: {
  area: StaffArea; staffId: string | null; entries: WaitingEntry[]; general?: WaitingEntry[];
  services: ServiceOption[]; profiles?: StationProfile[]; enabled: boolean; occupied?: boolean; owner?: boolean; allowDelete?: boolean; canSeat?: boolean;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [quantity, setQuantity] = useState(1);
  const [name, setName] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [target, setTarget] = useState(staffId ?? "");
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const [error, setError] = useState("");
  const next = entries[0] ?? general?.[0];
  const sameArea = profiles.filter((p) => p.area === area);
  const duration = entries.reduce((sum, item) => sum + turnDurationMinutes(item.durationMinutes), 0);
  const control = "min-h-10 rounded-lg border border-dark-outline px-3 py-1 text-sm disabled:opacity-50";

  async function send(command: object, endpoint = "/api/panel/queue") {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) });
      if (!response.ok) throw new Error((await response.json()).error ?? "No se pudo registrar el cambio.");
      dialog.current?.close();
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo registrar el cambio.");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="space-y-2 border-t border-dark-outline pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">Esperando ({entries.length} · ~{duration} min)</p>
        {staffId && <button type="button" disabled={!enabled || busy} className={control} onClick={() => void send({ action: "add", area, staffId, quantity: 1, serviceId: null })}>+1 en espera</button>}
        <button type="button" disabled={!enabled || busy} className={control}
          onClick={() => { setTarget(staffId ?? ""); setQuantity(1); setName(""); setServiceId(""); setError(""); dialog.current?.showModal(); }}>+ Varios</button>
      </div>
      {staffId && next && !occupied && <button type="button" disabled={busy || !canSeat}
        className="min-h-11 w-full rounded-lg bg-gold px-3 font-semibold text-black disabled:opacity-50"
        onClick={() => void send({ action: "seat-queue", staffId, waitingId: next.id }, "/api/panel/stations")}>
        Sentar siguiente · {next.name}
      </button>}
      {!!entries.length && <ul className="space-y-2">
        {entries.map((entry, index) => <li className="rounded-lg border border-dark-outline p-2" key={entry.id}>
          <p className="font-medium">{entry.name}</p>
          <p className="text-xs text-dark-muted">{entry.isServicePendingDefinition ? "Por definir" : services.find((s) => s.id === entry.serviceId)?.name ?? "Servicio"} · {turnDurationMinutes(entry.durationMinutes)} min</p>
          <div className="mt-1 flex flex-wrap gap-1">
            <button type="button" className={control} disabled={busy || index === 0}
              aria-label={`Subir ${entry.name}`} onClick={() => void send({ action: "up", id: entry.id })}>↑</button>
            <button type="button" className={control} disabled={busy || index === entries.length - 1} aria-label={`Bajar ${entry.name}`} onClick={() => void send({ action: "down", id: entry.id })}>↓</button>
            {owner && <label className="flex items-center gap-1 text-sm">Mover a: <select aria-label={`Mover a otra silla: ${entry.name}`} disabled={busy} value={entry.staffId ?? ""}
              className={control} onChange={(event) => void send({ action: "move", id: entry.id, staffId: event.target.value || null })}>
              <option value="">Cola general</option>
              {sameArea.map((p) => <option key={p.staffId} value={p.staffId}>{p.name}</option>)}
            </select></label>}
            {allowDelete && <button type="button" disabled={busy} className={control + " ml-auto text-red-200"} onClick={() => {
              if (window.confirm(`¿Quitar a ${entry.name} de la espera?`)) void send({ action: "remove", id: entry.id });
            }}>Eliminar</button>}
          </div>
        </li>)}
      </ul>}
      {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
      <dialog ref={dialog} aria-labelledby={title} className="m-auto w-[min(94vw,30rem)] rounded-xl border border-dark-outline bg-dark-elevated p-5 text-on-dark-elevated backdrop:bg-black/70">
        <form className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          void send({ action: "add", area, staffId: target || null, quantity, name, serviceId: serviceId || null });
        }}>
          <h3 id={title} className="font-headline text-xl">Agregar varios turnos</h3>
          <fieldset className="flex flex-wrap gap-2"><legend className="text-sm">Personas</legend>
            {[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" aria-pressed={quantity === n}
              className={control + (quantity === n ? " bg-gold text-black" : "")} onClick={() => setQuantity(n)}>{n}</button>)}
          </fieldset>
          <p className="text-xs text-dark-muted">Crea un turno por persona</p>
          <label className="grid gap-1 text-sm">Nombre (opcional)
            <input placeholder="Ej: Carlos, o Papá + 2 hijos" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} className={control} />
          </label>
          {owner && <label className="grid gap-1 text-sm">Silla
            <select value={target} onChange={(e) => setTarget(e.target.value)} className={control}>
              <option value="">Cola general</option>{sameArea.map((p) => <option key={p.staffId} value={p.staffId}>{p.name}</option>)}
            </select>
          </label>}
          <label className="grid gap-1 text-sm">Servicio
            <select value={serviceId} onChange={(e) => setServiceId(e.target.value)} className={control}>
              <option value="">Por definir (~{turnDurationMinutes()} min)</option>
              {services.map((service) => <option key={service.id} value={service.id}>{service.name} · {turnDurationMinutes(service.durationMinutes)} min</option>)}
            </select>
          </label>
          {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className={control} onClick={() => dialog.current?.close()}>Cerrar</button>
            <button type="submit" disabled={busy} className="min-h-11 rounded-lg bg-gold px-4 font-semibold text-black disabled:opacity-50">Agregar a espera</button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
