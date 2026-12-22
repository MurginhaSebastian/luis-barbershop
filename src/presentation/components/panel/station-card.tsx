"use client";

import { useRouter } from "next/navigation";
import Image from "next/image";
import { Armchair, Sparkles } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { shopTime } from "@/application/shop-time";
import type { StationCommand, StationProfile } from "@/application/ports/repositories/station-repository";
import type { StationDay } from "@/application/use-cases/agenda/get-station-day";
import type { AppointmentSource } from "@/core/entities/appointment";
import { cn } from "@/presentation/lib/utils";
import { AbsenceControls } from "./absence-controls";

const sourceLabels: Record<AppointmentSource, string> = {
  WHATSAPP: "WhatsApp", PANEL: "Panel", WALK_IN: "Al paso", LEGACY: "Canal sin registrar",
};
const actionClass = "inline-flex min-h-12 w-full items-center justify-center rounded-lg bg-gold px-4 py-3 font-semibold text-black hover:brightness-110 disabled:opacity-50";

const chairImages = new Map([
  ["luis", "/images/chairs/luis.png"],
  ["keyler", "/images/chairs/keyler.png"],
  ["miguel", "/images/chairs/miguel.png"],
  ["jessi", "/images/chairs/jessi.png"],
]);

function StationIllustration({ profile, occupied }: { profile: StationProfile; occupied: boolean }) {
  const [failed, setFailed] = useState(false);
  const image = chairImages.get(profile.slug ?? "");
  const spa = profile.area === "SPA";
  const label = `Silla de ${spa ? "Spa" : "barbería"} de ${profile.name}`;
  const Icon = spa ? Sparkles : Armchair;

  return (
    <div className={cn("relative mx-auto grid aspect-square w-full max-w-80 place-items-center rounded-2xl",
      occupied ? "bg-gold/10" : "bg-dark-canvas/30")}>
      {image && !failed ? (
        <Image src={image} alt={label} fill sizes="(max-width: 400px) 80vw, 320px"
          className={cn("object-contain transition-[opacity,filter] duration-300 motion-reduce:transition-none",
            occupied ? "opacity-100 drop-shadow-[0_0_16px_rgba(212,175,55,0.5)]" : "opacity-95")}
          onError={() => setFailed(true)} />
      ) : (
        <Icon role="img" aria-label={label} className={cn("size-24", occupied ? "text-gold" : "text-dark-muted")} />
      )}
    </div>
  );
}

export function StationCard({ day, asOf, staff, hasWaiting }: { day: StationDay; asOf: number; staff?: boolean; hasWaiting?: boolean }) {
  const { profile, live, next, freeUntil, services, canOperate, isWithinBusinessHours, businessHoursMessage } = day;
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [serviceId, setServiceId] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [clock, setClock] = useState(asOf);
  const locked = useRef(false);

  useEffect(() => {
    if (!live) return;
    const tick = () => setClock(Date.now());
    const timer = window.setInterval(tick, 10_000);
    return () => window.clearInterval(timer);
  }, [live]);

  async function operate(command: StationCommand) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/panel/stations", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        if (response.status === 409 || result?.code === "OUTSIDE_BUSINESS_HOURS") router.refresh();
        throw new Error(result?.error ?? "No se pudo registrar la atención.");
      }
      dialog.current?.close();
      setServiceId("");
      setName("");
      if (command.action === "finish" && hasWaiting) setNotice("Atención terminada. Hay clientes en espera. Puedes sentar al siguiente.");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo registrar la atención.");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  const estimate = Math.max(1, live?.durationMinutes ?? 1);
  const elapsed = live?.startedAt ? Math.max(0, (Math.max(clock, asOf) - live.startedAt.getTime()) / 60_000) : 0;
  const remaining = Math.max(0, Math.ceil(estimate - elapsed));
  const staffId = profile.staffId;
  const canFinish = canOperate || (!staff && live?.source === "WALK_IN" && Boolean(live.groupId));
  return (
    <article className={cn("space-y-4 rounded-xl border bg-dark-elevated p-4 text-on-dark-elevated sm:p-5",
      day.absenceId ? "opacity-70 border-dark-outline" : live ? "border-gold/55" : next ? "border-sky-400/45" : "border-emerald-400/45")}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="break-words font-headline text-lg">{day.label}{!staff && ` • ${profile.name}`}</h2>
          <span className={cn("inline-block rounded-full px-2 py-1 text-xs font-semibold",
            live ? "bg-gold/15 text-gold" : next ? "bg-sky-400/15 text-sky-200" : "bg-emerald-400/15 text-emerald-200")}>
            {day.absenceId ? "Ausente hoy" : live ? "En silla" : next ? "Próximo turno" : "Libre"}
          </span>
        </div>
        {!staff && <AbsenceControls staffId={profile.staffId} name={profile.name} absenceId={day.absenceId} />}
        <StationIllustration key={profile.slug ?? profile.staffId} profile={profile} occupied={Boolean(live)} />
      </div>
      {live ? (
        <>
          <div>
            <p className="font-semibold">{live.customerName}</p>
            <p className="text-sm text-dark-muted">{live.services.join(" · ")}</p>
          </div>
          <div className="space-y-1">
            <progress aria-label="Tiempo transcurrido" max={estimate} value={Math.min(estimate, elapsed)}
              className="block h-2 w-full overflow-hidden rounded-full accent-gold" />
            <p className="text-xs text-dark-muted">{remaining ? `${remaining} min restantes aprox.` : "Tiempo estimado cumplido"}</p>
          </div>
          {canFinish && live.isServicePendingDefinition && (
            <div className="space-y-2">
              <label className="grid gap-1 text-sm">Servicio real
                <select value={serviceId} onChange={(event) => setServiceId(event.target.value)}
                  className="min-h-11 rounded-lg border border-dark-outline bg-dark-canvas px-3">
                  <option value="">Elige el servicio</option>
                  {services.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}
                </select>
              </label>
              <button type="button" disabled={busy || !serviceId} className="min-h-10 rounded-lg border border-dark-outline px-3 disabled:opacity-50"
                onClick={() => void operate({ action: "define-service", staffId, appointmentId: live.id, serviceId })}>Definir servicio</button>
            </div>
          )}
          {canFinish && <button type="button" className={actionClass} disabled={busy || (live.isServicePendingDefinition && !serviceId)}
            onClick={() => void operate({ action: "finish", staffId, appointmentId: live.id, ...(live.isServicePendingDefinition ? { serviceId } : {}) })}>✓ Terminar corte</button>}
        </>
      ) : next ? (
        <>
          <p>{next.customerName} • {shopTime(next.start)} <span className="text-sm text-dark-muted">({sourceLabels[next.source]})</span></p>
          {canOperate && <button type="button" className={actionClass} disabled={busy}
            onClick={() => void operate({ action: "seat", staffId, appointmentId: next.id })}>Sentar en silla</button>}
        </>
      ) : (
        <>
          <p className="text-dark-muted">{freeUntil ? `Libre hasta ${shopTime(freeUntil)}` : "Disponible"}</p>
          {canOperate && <button type="button" className={actionClass} disabled={busy || !isWithinBusinessHours || services.length === 0}
            onClick={() => { setError(""); dialog.current?.showModal(); setModalOpen(true); }}>
            {staff ? "⚡ Cliente al paso (Ahora)" : "+ Al paso"}
          </button>}
        </>
      )}
      {canOperate && !isWithinBusinessHours && businessHoursMessage && (
        <p className="text-xs text-dark-muted" role="status">{businessHoursMessage}</p>
      )}
      {notice && !live && <p role="status" className="text-sm text-gold">{notice}</p>}
      {error && !modalOpen && <p role="alert" className="text-sm text-red-200">{error}</p>}
      {canOperate && <dialog ref={dialog} aria-labelledby={titleId} onClose={() => { setModalOpen(false); setError(""); }}
        className="m-auto max-h-[85dvh] w-[min(94vw,34rem)] overflow-y-auto rounded-xl border border-dark-outline bg-dark-elevated p-5 text-on-dark-elevated backdrop:bg-black/70">
        <form className="space-y-4" onSubmit={(event) => {
          event.preventDefault();
          if (isWithinBusinessHours) void operate({ action: "walk-in", staffId, serviceId, customerName: name });
        }}>
          <div className="flex items-center justify-between gap-3">
            <h3 id={titleId} className="font-headline text-xl">Cliente al paso</h3>
            <button type="button" className="min-h-11 px-2 text-dark-muted" onClick={() => dialog.current?.close()}>Cerrar</button>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm text-dark-muted">Servicio</legend>
            <div className="grid grid-cols-2 gap-2">
              {services.map((service) => (
                <label key={service.id} aria-label={`${service.name}, ${service.durationMinutes} minutos`} className="cursor-pointer">
                  <input type="radio" name="service" value={service.id} checked={serviceId === service.id}
                    onChange={() => setServiceId(service.id)} className="peer sr-only" />
                  <span className="flex min-h-16 flex-col justify-center rounded-lg border border-dark-outline px-3 py-2 peer-checked:border-gold peer-checked:bg-gold/10 peer-focus-visible:outline-2 peer-focus-visible:outline-gold">
                    <span>{service.name}</span>
                    <span className="text-xs text-dark-muted">{service.durationMinutes} min</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block space-y-1 text-sm">
            <span>Nombre del cliente (opcional)</span>
            <input value={name} onChange={(event) => setName(event.target.value)} maxLength={60}
              placeholder="Cliente al paso" className="block min-h-11 w-full rounded-lg border border-dark-outline bg-dark-canvas px-3" />
          </label>
          {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
          {!isWithinBusinessHours && businessHoursMessage && <p className="text-xs text-dark-muted" role="status">{businessHoursMessage}</p>}
          <button type="submit" className={actionClass} disabled={busy || !serviceId || !isWithinBusinessHours}>⚡ Sentar en silla ahora</button>
        </form>
      </dialog>}
    </article>
  );
}
