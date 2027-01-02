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
import { CutCorrection } from "./cut-correction";
import { turnDeadline } from "@/core/scheduling/turn-autoclose";
import { turnDurationMinutes } from "@/core/scheduling/turn-duration";
import type { StationCapacity, WaitingEntry } from "@/core/scheduling/waiting-queue";
import { queueCapacityFeedback } from "@/presentation/lib/queue-capacity";
import { PaymentModal } from "./staff-payments";

const sourceLabels: Record<AppointmentSource, string> = {
  WHATSAPP: "WhatsApp", PANEL: "Panel", WALK_IN: "Al paso", LEGACY: "Canal sin registrar",
};
const actionClass = "inline-flex min-h-12 w-full items-center justify-center rounded-lg bg-gold px-4 py-3 font-semibold text-black hover:brightness-110 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-gold";

const chairImages = new Map([
  ["luis", "/images/chairs/luis.png"],
  ["keyler", "/images/chairs/keyler.png"],
  ["miguel", "/images/chairs/miguel.png"],
  ["jessi", "/images/chairs/jessi.png"],
]);

function StationIllustration({ profile, occupied, compact = false }: { profile: StationProfile; compact?: boolean; occupied: boolean }) {
  const [failed, setFailed] = useState(false);
  const image = chairImages.get(profile.slug ?? "");
  const spa = profile.area === "SPA";
  const label = `Silla de ${spa ? "Spa" : "barbería"} de ${profile.name}`;
  const Icon = spa ? Sparkles : Armchair;

  return (
    <div className={cn("relative grid place-items-center rounded-2xl",
      compact ? "size-16 shrink-0 sm:size-20" : "mx-auto aspect-square w-full max-w-80",
      occupied ? "bg-gold/10" : "bg-dark-canvas/30")}>
      {image && !failed ? (
        <Image src={image} alt={label} fill sizes={compact ? "80px" : "(max-width: 400px) 80vw, 320px"}
          className={cn("object-contain transition-[opacity,filter] duration-300 motion-reduce:transition-none",
            occupied ? "opacity-100 drop-shadow-[0_0_16px_rgba(212,175,55,0.5)]" : "opacity-95")}
          onError={() => setFailed(true)} />
      ) : (
        <Icon role="img" aria-label={label} className={cn(compact ? "size-9" : "size-24", occupied ? "text-gold" : "text-dark-muted")} />
      )}
    </div>
  );
}

export function StationCard({ day, asOf, staff, waiting = [], capacity, capacityStopped = false, capacityStaffId, capacityScheduled = false }: { day: StationDay; asOf: number; staff?: boolean; waiting?: WaitingEntry[]; capacity: ReadonlyMap<string, StationCapacity>; capacityStopped?: boolean; capacityStaffId?: string | null; capacityScheduled?: boolean }) {
  const { profile, live, next, freeUntil, services, canOperate, isWithinBusinessHours, businessHoursMessage } = day;
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const finishDialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [serviceId, setServiceId] = useState("");
  const [pendingServices, setPendingServices] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [offerNext, setOfferNext] = useState(false);
  const [busy, setBusy] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [chargeId, setChargeId] = useState<string | null>(null);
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
      finishDialog.current?.close();
      setServiceId("");
      setName("");
      if (staff && (command.action === "finish" || command.action === "assign-service")) setChargeId(command.appointmentId);
      if (command.action === "finish" && waiting.length) {
        setNotice("Atención terminada. Hay clientes en espera. Puedes sentar al siguiente.");
        setOfferNext(true);
      } else setOfferNext(false);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo registrar la atención.");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  const duration = live?.durationMinutes ?? turnDurationMinutes(undefined, profile.area);
  const estimate = live?.startedAt ? Math.max(1, (turnDeadline(live.startedAt, duration, live.extensionMinutes).getTime() - live.startedAt.getTime()) / 60_000) : duration;
  const elapsed = live?.startedAt ? Math.max(0, (Math.max(clock, asOf) - live.startedAt.getTime()) / 60_000) : 0;
  const remaining = Math.max(0, Math.ceil(estimate - elapsed));
  const staffId = profile.staffId;
  const canFinish = canOperate;
  const canVoid = !staff || Boolean(profile.allowStaffVoidActiveCut);
  const baseFeedback = queueCapacityFeedback(capacity, { staffId, area: profile.area, quantity: 1 });
  const allowsWalkIn = baseFeedback.fits || services.some((service) => queueCapacityFeedback(capacity, { staffId, area: profile.area, quantity: 1 }, service.durationMinutes).fits);
  const walkInFeedback = queueCapacityFeedback(capacity, { staffId, area: profile.area, quantity: 1 }, services.find((service) => service.id === serviceId)?.durationMinutes);
  const activeName = live?.customerName.replace(/^En espera #(\d+)$/, "En atención · Turno #$1");
  const nextWaiting = waiting[0];
  const seatNext = () => nextWaiting && void operate({ action: "seat-queue", staffId, waitingId: nextWaiting.id });
  function openWalkIn() {
    if (waiting.length && !window.confirm(`Hay ${waiting.length} persona(s) en espera. ¿Atender a alguien antes igual?`)) return;
    setError("");
    dialog.current?.showModal();
    setModalOpen(true);
  }
  return (
    <article className={cn("min-w-0 rounded-xl border bg-dark-elevated text-on-dark-elevated [&_button]:focus-visible:outline-2 [&_button]:focus-visible:outline-gold [&_select]:focus-visible:outline-2 [&_select]:focus-visible:outline-gold",
      staff ? "space-y-3 p-3 sm:p-4" : "space-y-4 p-4 sm:p-5",
      day.absenceId ? "opacity-70 border-dark-outline" : live ? "border-gold/55" : next ? "border-sky-400/45" : "border-emerald-400/45")}>
      <div className="space-y-4">
        <div className={staff ? "flex min-w-0 items-center gap-3" : undefined}>
          {staff && <StationIllustration key={profile.slug ?? profile.staffId} profile={profile} occupied={Boolean(live)} compact />}
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
          <h2 className="break-words font-headline text-lg">{staff ? "Estado de silla" : `${day.label} • ${profile.name}`}</h2>
          <span className={cn("inline-block rounded-full px-2 py-1 text-xs font-semibold",
            live ? "bg-gold/15 text-gold" : next ? "bg-sky-400/15 text-sky-200" : "bg-emerald-400/15 text-emerald-200")}>
            {day.absenceId ? "Ausente hoy" : live ? "En silla" : next ? "Próximo turno" : nextWaiting ? "Siguiente listo" : "Libre"}
          </span>
          {!staff && <AbsenceControls staffId={profile.staffId} name={profile.name} absenceId={day.absenceId} paused={capacityScheduled || (capacityStopped && capacityStaffId !== null)} />}
          </div>
        </div>
        {capacityStopped && <p className="rounded-md bg-amber-400/15 px-2 py-1 text-sm font-semibold text-amber-200">Cupo lleno / Sin nuevos cortes</p>}
        {!staff && <StationIllustration key={profile.slug ?? profile.staffId} profile={profile} occupied={Boolean(live)} />}
      </div>
      {live ? (
        <>
          <div>
            <p className="font-semibold">{activeName}</p>
            <p className="text-sm text-dark-muted">{live.services.join(" · ")}</p>
            {live.notes && <p className="mt-1 break-words text-sm text-dark-muted">Observaciones: {live.notes}</p>}
          </div>
          <div className="space-y-1">
            <progress aria-label="Tiempo transcurrido" max={estimate} value={Math.min(estimate, elapsed)}
              className="block h-2 w-full overflow-hidden rounded-full accent-gold" />
            <p className="text-xs text-dark-muted">{remaining ? `${remaining} min restantes aprox.` : "Tiempo estimado cumplido"}</p>
          </div>
          {canFinish && live.isServicePendingDefinition && (
            <div className="space-y-1">
              <p className="text-xs font-medium text-amber-200">Servicio pendiente</p>
              <div className="flex items-center gap-2">
                <select aria-label="Servicio real" value={serviceId} onChange={(event) => setServiceId(event.target.value)} className="min-w-0 flex-1 min-h-11 rounded-lg border border-dark-outline bg-dark-canvas px-2 text-sm">
                  <option value="">Elige el servicio</option>
                  {services.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}
                </select>
                <button type="button" disabled={busy || !serviceId} className="min-h-11 rounded-lg border border-dark-outline px-3 text-sm disabled:opacity-50" onClick={() => void operate({ action: "define-service", staffId, appointmentId: live.id, serviceId })}>Guardar</button>
              </div>
            </div>
          )}
          {canFinish && <button type="button" disabled={busy} className="min-h-11 px-2 text-sm underline text-on-dark-elevated" onClick={() => void operate({ action: "extend", staffId, appointmentId: live.id })}>+15 min</button>}
          {canFinish && <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={actionClass + " min-w-0 flex-1"} disabled={busy}
              onClick={() => live.isServicePendingDefinition ? finishDialog.current?.showModal() : void operate({ action: "finish", staffId, appointmentId: live.id })}>✓ Terminar corte</button>
            <CutCorrection appointment={live} canVoid={canVoid} />
          </div>}
          {canFinish && live.isServicePendingDefinition && <dialog ref={finishDialog} aria-label="Definir servicio y terminar" className="m-auto w-[min(94vw,28rem)] rounded-xl border border-dark-outline bg-dark-elevated p-5 text-on-dark-elevated backdrop:bg-black/70">
            <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); if (serviceId) void operate({ action: "finish", staffId, appointmentId: live.id, serviceId }); }}>
              <h3 className="font-headline text-lg">Definir servicio y terminar</h3>
              <label className="block text-sm">Servicio real<select required value={serviceId} onChange={(event) => setServiceId(event.target.value)} className="mt-1 block w-full min-h-11 rounded-lg border border-dark-outline bg-dark-canvas px-3"><option value="">Elige el servicio</option>{services.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}</select></label>
              {error && <p role="alert" className="text-red-200">{error}</p>}
              <div className="flex gap-2"><button type="button" className="min-h-11 px-2" onClick={() => finishDialog.current?.close()}>Volver</button><button type="submit" className={actionClass} disabled={busy || !serviceId}>Confirmar y terminar</button></div>
            </form>
          </dialog>}
        </>
      ) : next ? (
        <>
          <p>{next.customerName} • {shopTime(next.start)} <span className="text-sm text-dark-muted">({sourceLabels[next.source]})</span></p>
          {next.notes && <p className="break-words text-sm text-dark-muted">Observaciones: {next.notes}</p>}
          {canOperate && <button type="button" className={actionClass} disabled={busy}
            onClick={() => void operate({ action: "seat", staffId, appointmentId: next.id })}>Sentar en silla</button>}
        </>
      ) : (
        <>
          <p className="text-dark-muted">{nextWaiting ? `${waiting.length} en espera` : freeUntil ? `Libre hasta ${shopTime(freeUntil)}` : "Disponible"}</p>
          {canOperate && nextWaiting && <button type="button" className={actionClass} disabled={busy} onClick={seatNext}>Sentar siguiente · {nextWaiting.name}</button>}
          {canOperate && <button type="button" className={nextWaiting ? "min-h-11 rounded-lg border border-dark-outline px-3 text-sm text-dark-muted disabled:opacity-50" : actionClass} disabled={busy || !isWithinBusinessHours || capacityStopped || !allowsWalkIn}
            onClick={openWalkIn}>
            {staff ? "Cliente al paso (Ahora)" : nextWaiting ? "Atender otro antes" : "+ Al paso"}
          </button>}
        </>
      )}
      {canOperate && day.pendingAssignments.length > 0 && <section className="space-y-2 rounded-lg border border-dark-outline p-3" aria-label="Servicios pendientes">
        <h3 className="text-sm font-semibold text-amber-200">Servicios pendientes ({day.pendingAssignments.length})</h3>
        {staff && <p className="text-sm text-dark-muted">Asigna el servicio real antes de registrar el cobro.</p>}
        {day.pendingAssignments.map((item) => <div key={item.id} className="space-y-1 border-t border-dark-outline pt-2">
          <p className="text-sm">{item.customerName} · {new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", day: "numeric", month: "short" }).format(item.start)} {shopTime(item.start)}</p>
          <div className="flex gap-2"><select aria-label={`Servicio de ${item.customerName}`} value={pendingServices[item.id] ?? ""} onChange={(event) => setPendingServices((values) => ({ ...values, [item.id]: event.target.value }))} className="min-h-11 min-w-0 flex-1 rounded border border-dark-outline bg-dark-canvas p-2 text-sm"><option value="">Elige servicio</option>{services.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}</select><button type="button" disabled={busy || !pendingServices[item.id]} className="min-h-11 rounded border border-dark-outline px-2 text-sm disabled:opacity-50" onClick={() => void operate({ action: "assign-service", staffId, appointmentId: item.id, serviceId: pendingServices[item.id] })}>Guardar</button></div>
        </div>)}
      </section>}
      {canOperate && !isWithinBusinessHours && businessHoursMessage && (
        <p className="text-xs text-dark-muted" role="status">{businessHoursMessage}</p>
      )}
      {notice && !live && <p role="status" className="text-sm text-gold">{notice}</p>}
      {offerNext && !live && nextWaiting && <div className="space-y-2 rounded-lg border border-gold/40 p-3">
        <p className="text-sm">¿Sentar a {nextWaiting.name} ahora?</p>
        <div className="flex gap-2"><button type="button" disabled={busy} className="min-h-11 rounded-lg border border-gold px-3 text-sm text-gold disabled:opacity-50" onClick={seatNext}>Sentar ahora</button><button type="button" className="min-h-11 px-3 text-sm" onClick={() => setOfferNext(false)}>Dejar libre</button></div>
      </div>}
      {error && !modalOpen && <p role="alert" className="text-sm text-red-200">{error}</p>}
      {staff && <PaymentModal appointmentId={chargeId} onClose={() => setChargeId(null)} onPaid={() => { setChargeId(null); setNotice("Cobro registrado en caja."); }} />}
      {canOperate && <dialog ref={dialog} aria-labelledby={titleId} onClose={() => { setModalOpen(false); setError(""); }}
        className="m-auto max-h-[85dvh] w-[min(94vw,34rem)] overflow-y-auto rounded-xl border border-dark-outline bg-dark-elevated p-5 text-on-dark-elevated backdrop:bg-black/70">
        <form className="space-y-4" onSubmit={(event) => {
          event.preventDefault();
          if (isWithinBusinessHours && !capacityStopped && walkInFeedback.fits) void operate({ action: "walk-in", staffId, serviceId: serviceId || undefined, customerName: name });
        }}>
          <div className="flex items-center justify-between gap-3">
            <h3 id={titleId} className="font-headline text-xl">Cliente al paso</h3>
            <button type="button" className="min-h-11 px-2 text-dark-muted" onClick={() => dialog.current?.close()}>Cerrar</button>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm text-dark-muted">Servicio</legend>
            <div className="grid grid-cols-2 gap-2">
              <label className="cursor-pointer"><input type="radio" name="service" value="" checked={!serviceId} onChange={() => setServiceId("")} className="peer sr-only" /><span className="flex min-h-16 flex-col justify-center rounded-lg border border-dark-outline px-3 py-2 peer-checked:border-gold peer-checked:bg-gold/10 peer-focus-visible:outline-2 peer-focus-visible:outline-gold">Por definir (~{turnDurationMinutes(undefined, profile.area)} min)</span></label>
              {services.map((service) => (
                <label key={service.id} aria-label={`${service.name}, ${turnDurationMinutes(service.durationMinutes, profile.area)} minutos`} className="cursor-pointer">
                  <input type="radio" name="service" value={service.id} checked={serviceId === service.id}
                    onChange={() => setServiceId(service.id)} className="peer sr-only" />
                  <span className="flex min-h-16 flex-col justify-center rounded-lg border border-dark-outline px-3 py-2 peer-checked:border-gold peer-checked:bg-gold/10 peer-focus-visible:outline-2 peer-focus-visible:outline-gold">
                    <span>{service.name}</span>
                    <span className="text-xs text-dark-muted">{turnDurationMinutes(service.durationMinutes, profile.area)} min</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <p role="status" className={walkInFeedback.fits ? "text-sm text-dark-muted" : "text-sm text-red-200"}>{walkInFeedback.message}</p>
          <label className="block space-y-1 text-sm">
            <span>Nombre del cliente (opcional)</span>
            <input value={name} onChange={(event) => setName(event.target.value)} maxLength={60}
              placeholder="Cliente al paso" className="block min-h-11 w-full rounded-lg border border-dark-outline bg-dark-canvas px-3" />
          </label>
          {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
          {!isWithinBusinessHours && businessHoursMessage && <p className="text-xs text-dark-muted" role="status">{businessHoursMessage}</p>}
          <button type="submit" className={actionClass} disabled={busy || !isWithinBusinessHours || capacityStopped || !walkInFeedback.fits}>⚡ Sentar en silla ahora</button>
        </form>
      </dialog>}
    </article>
  );
}
