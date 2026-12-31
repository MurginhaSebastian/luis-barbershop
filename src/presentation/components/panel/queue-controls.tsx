"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import type { StationCapacity, WaitingEntry } from "@/core/scheduling/waiting-queue";
import { turnDurationMinutes } from "@/core/scheduling/turn-duration";
import type { StaffArea } from "@/core/entities/staff-access";
import type { StationProfile } from "@/application/ports/repositories/station-repository";
import { queueCapacityFeedback } from "@/presentation/lib/queue-capacity";

type ServiceOption = { id: string; name: string; durationMinutes: number };

export function QueueControls({ area, staffId, entries, services, profiles = [], enabled, capacity, owner = false, allowDelete = true }: {
  area: StaffArea; staffId: string | null; entries: WaitingEntry[];
  services: ServiceOption[]; profiles?: StationProfile[]; enabled: boolean; capacity: ReadonlyMap<string, StationCapacity>; owner?: boolean; allowDelete?: boolean;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const removeDialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [quantity, setQuantity] = useState(1);
  const [name, setName] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [target, setTarget] = useState(staffId ?? "");
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const [error, setError] = useState("");
  const [editingService, setEditingService] = useState<string | null>(null);
  const [removing, setRemoving] = useState<WaitingEntry | null>(null);
  const [reason, setReason] = useState("");
  const sameArea = profiles.filter((p) => p.area === area);
  const duration = entries.reduce((sum, item) => sum + turnDurationMinutes(item.durationMinutes, item.area), 0);
  const quickFeedback = queueCapacityFeedback(capacity, { staffId, area, quantity: 1 });
  const allowsGroupModal = quickFeedback.fits || services.some((service) => queueCapacityFeedback(capacity, { staffId, area, quantity: 1 }, service.durationMinutes).fits);
  const modalFeedback = queueCapacityFeedback(capacity, { staffId: target || null, area, quantity }, services.find((service) => service.id === serviceId)?.durationMinutes);
  const control = "min-h-11 rounded-lg border border-dark-outline px-3 py-1 text-sm disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-gold";

  async function send(command: object, endpoint = "/api/panel/queue") {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) });
      if (!response.ok) throw new Error((await response.json()).error ?? "No se pudo registrar el cambio.");
      dialog.current?.close();
      removeDialog.current?.close();
      setEditingService(null);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo registrar el cambio.");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return (
    <section aria-label="Cola de espera" className={owner ? "space-y-2 border-t border-dark-outline pt-3" : "min-w-0 space-y-2"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">Esperando ({entries.length} · ~{duration} min)</p>
        {staffId && <button type="button" disabled={!enabled || busy || !quickFeedback.fits} className={control} onClick={() => void send({ action: "add", area, staffId, quantity: 1, serviceId: null })}>+1 en espera</button>}
        <button type="button" disabled={!enabled || busy || (!owner && !allowsGroupModal)} className={control}
          onClick={() => { setTarget(staffId ?? ""); setQuantity(1); setName(""); setServiceId(""); setError(""); dialog.current?.showModal(); }}>+ Varios</button>
      </div>
      {staffId && enabled && !quickFeedback.fits && <p className="text-xs text-dark-muted">{quickFeedback.priorBooking ? quickFeedback.message : `Sin tiempo antes del cierre${quickFeedback.close ? ` (${quickFeedback.close})` : ""}`}</p>}
      {!!entries.length && <ul className="space-y-2">
        {entries.map((entry, index) => <li className="rounded-lg border border-dark-outline p-2" key={entry.id}>
          <p className="font-medium">{entry.name}</p>
          <button type="button" className="min-h-11 rounded-lg text-sm text-gold underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-gold" disabled={busy} onClick={() => { setError(""); setEditingService(editingService === entry.id ? null : entry.id); }}>{entry.isServicePendingDefinition ? "Por definir" : services.find((s) => s.id === entry.serviceId)?.name ?? "Servicio"} · {turnDurationMinutes(entry.durationMinutes, entry.area)} min</button>
          {editingService === entry.id && <div className="mt-2 flex flex-wrap gap-1" aria-label={`Servicio de ${entry.name}`}>
            <button type="button" className={control} disabled={busy} onClick={() => void send({ action: "define-service", id: entry.id, serviceId: null })}>Por definir · {turnDurationMinutes(undefined, area)} min</button>
            {services.map((service) => <button key={service.id} type="button" className={control} disabled={busy} onClick={() => void send({ action: "define-service", id: entry.id, serviceId: service.id })}>{service.name} · {turnDurationMinutes(service.durationMinutes, area)} min</button>)}
          </div>}
          <div className="mt-1 flex flex-wrap gap-1">
            <button type="button" className={control} disabled={busy || index === 0}
              aria-label={`Subir ${entry.name}`} onClick={() => void send({ action: "up", id: entry.id })}>↑</button>
            <button type="button" className={control} disabled={busy || index === entries.length - 1} aria-label={`Bajar ${entry.name}`} onClick={() => void send({ action: "down", id: entry.id })}>↓</button>
            {owner && <label className="flex items-center gap-1 text-sm">Mover a: <select aria-label={`Mover a otra silla: ${entry.name}`} disabled={busy} value={entry.staffId ?? ""}
              className={control} onChange={(event) => void send({ action: "move", id: entry.id, staffId: event.target.value || null })}>
              <option value="">Cola general</option>
              {sameArea.map((p) => <option key={p.staffId} value={p.staffId}>{p.name}</option>)}
            </select></label>}
            {allowDelete && <button type="button" disabled={busy} className={control + " ml-auto inline-flex items-center gap-1 text-red-200"} onClick={() => { setRemoving(entry); setReason(""); setError(""); removeDialog.current?.showModal(); }}><Trash2 className="size-4" aria-hidden />Eliminar</button>}
          </div>
        </li>)}
      </ul>}
      {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
      <dialog ref={removeDialog} aria-label="Eliminar turno en espera" className="m-auto w-[min(94vw,28rem)] rounded-xl border border-dark-outline bg-dark-elevated p-5 text-on-dark-elevated backdrop:bg-black/70">
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); if (removing) void send({ action: "remove", id: removing.id, reason: reason.trim() || undefined }); }}>
          <h3 className="font-headline text-lg">¿Quitar a {removing?.name} de la espera?</h3>
          <div className="flex flex-wrap gap-2">{["Se fue sin esperar", "Registrado por error", "Otro"].map((value) => <button key={value} type="button" aria-pressed={reason === value} className={control + (reason === value ? " border-gold text-gold" : "")} onClick={() => setReason(value)}>{value}</button>)}</div>
          <label className="grid gap-1 text-sm">Motivo (opcional)<input className={control} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={200} /></label>
          {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
          <div className="flex justify-end gap-2"><button type="button" className={control} onClick={() => removeDialog.current?.close()}>Cancelar</button><button type="submit" className={control + " text-red-200"} disabled={busy}>Confirmar eliminación</button></div>
        </form>
      </dialog>
      <dialog ref={dialog} aria-labelledby={title} className="m-auto w-[min(94vw,30rem)] rounded-xl border border-dark-outline bg-dark-elevated p-5 text-on-dark-elevated backdrop:bg-black/70">
        <form className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          if (modalFeedback.fits) void send({ action: "add", area, staffId: target || null, quantity, name, serviceId: serviceId || null });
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
          <p role="status" className={modalFeedback.fits ? "text-sm text-dark-muted" : "text-sm text-red-200"}>{modalFeedback.message}</p>
          {owner && <label className="grid gap-1 text-sm">Silla
            <select value={target} onChange={(e) => setTarget(e.target.value)} className={control}>
              <option value="">Cola general</option>{sameArea.map((p) => <option key={p.staffId} value={p.staffId}>{p.name}</option>)}
            </select>
          </label>}
          <label className="grid gap-1 text-sm">Servicio
            <select value={serviceId} onChange={(e) => setServiceId(e.target.value)} className={control}>
              <option value="">Por definir (~{turnDurationMinutes(undefined, area)} min)</option>
              {services.map((service) => <option key={service.id} value={service.id}>{service.name} · {turnDurationMinutes(service.durationMinutes, area)} min</option>)}
            </select>
          </label>
          {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className={control} onClick={() => dialog.current?.close()}>Cerrar</button>
            <button type="submit" disabled={busy || !modalFeedback.fits} className="min-h-11 rounded-lg bg-gold px-4 font-semibold text-black disabled:opacity-50">Agregar a espera</button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
