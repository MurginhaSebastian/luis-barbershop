"use client";

import { useState } from "react";
import Link from "next/link";
import { AREA_LABEL, CONSULTATION_CUT_ID, primaryArea, type Barber, type Service, type ServiceArea } from "@/core/entities/catalog";
import { turnDurationMinutes } from "@/core/scheduling/turn-duration";
import { formatPrice, formatTime } from "@/presentation/lib/format";

type Plan = { start: string; members: { staffId: string; name: string; duration: number; start: string; end: string }[] };
const field = "min-h-11 w-full rounded-lg border border-border bg-card px-3 text-foreground";
const button = "min-h-11 rounded-lg border border-border bg-card px-3 font-semibold disabled:opacity-50";
const section = "rounded-md border border-light-outline bg-light-card p-4 text-on-light-card sm:p-5";
function Step({ number, title }: { number: number; title: string }) {
  return <div className="mb-3"><p className="font-eyebrow text-label-sm text-gold-on-light uppercase">Paso {number}</p><h2 className="font-title text-title-lg">{title}</h2></div>;
}

export function PanelGroupBooking({ services, barbers, today, last, loadSlots, createAction }: { services: Service[]; barbers: Barber[]; today: string; last: string; loadSlots: (input: unknown) => Promise<{ plans: Plan[]; error?: string }>; createAction: (input: unknown) => Promise<{ ok?: boolean; error?: string }> }) {
  const [area, setArea] = useState<ServiceArea>("barberia");
  const [mode, setMode] = useState<"parallel" | "sequential">("sequential");
  const [people, setPeople] = useState<(string | null)[]>([null, null]);
  const [date, setDate] = useState(today);
  const [barberId, setBarberId] = useState<string | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [selected, setSelected] = useState<Plan | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [saved, setSaved] = useState(false);
  const catalog = services.filter((service) => service.active && service.id !== CONSULTATION_CUT_ID && (service.area ?? "barberia") === area);
  const professionals = barbers.filter((barber) => barber.active && primaryArea(barber) === area);
  const query = { area, mode, people: people.map((serviceId) => ({ serviceId })), date, barberId };

  function clearPlans() { setPlans([]); setSelected(null); setMessage(""); setSaved(false); }
  async function consult() {
    setBusy(true); clearPlans();
    try {
      const result = await loadSlots(query);
      setPlans(result.plans);
      if (!result.plans.length) setMessage(result.error || "No hay horas para el grupo completo antes del cierre. Cambia el día o la modalidad.");
    } catch { setMessage("No se pudieron consultar las horas."); }
    finally { setBusy(false); }
  }
  async function save() {
    if (!selected) return;
    setBusy(true); setMessage("");
    try {
      const result = await createAction({ ...query, name, phone: phone.replace(/\s|-/g, ""), start: selected.start, expectedBarberIds: selected.members.map((member) => member.staffId), expectedDurations: selected.members.map((member) => member.duration) });
      if (result.error) setMessage(result.error);
      else { setSaved(true); setPlans([]); setSelected(null); }
    } catch { setMessage("No se pudo guardar el grupo."); }
    finally { setBusy(false); }
  }

  return <form aria-label="Reservar cita grupal" className="mt-4 space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <section className={section}><Step number={1} title="Servicio" />
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <label>Área<select className={field} value={area} onChange={(event) => { setArea(event.target.value as ServiceArea); setPeople(people.map(() => null)); setBarberId(null); clearPlans(); }}>{Object.entries(AREA_LABEL).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <label>Personas<select className={field} value={people.length} onChange={(event) => { setPeople(Array.from({ length: Number(event.target.value) }, (_, index) => people[index] ?? null)); clearPlans(); }}>{[2, 3, 4, 5].map((count) => <option key={count}>{count}</option>)}</select></label>
        {people.map((serviceId, index) => <label key={index}>Servicio persona {index + 1}<select className={field} value={serviceId ?? ""} onChange={(event) => { setPeople(people.map((id, i) => i === index ? event.target.value || null : id)); clearPlans(); }}><option value="">Por definir · {turnDurationMinutes(undefined, area)} min</option>{catalog.map((service) => <option key={service.id} value={service.id}>{service.name} · {turnDurationMinutes(service.durationMinutes, area)} min</option>)}</select></label>)}
      </fieldset><p className="mt-3 text-sm text-light-muted">Total conocido del grupo: {formatPrice(people.reduce((sum, id) => sum + (catalog.find(service => service.id === id)?.priceCents ?? 0), 0))}{people.some(id => !id) && " + servicios por definir"}</p></section>
      <section className={section}><Step number={2} title="Profesional / Modalidad" />
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <label>Modalidad<select className={field} value={mode} onChange={(event) => { setMode(event.target.value as typeof mode); clearPlans(); }}><option value="sequential">Seguidas con un profesional</option><option value="parallel">En paralelo</option></select></label>
        <label>Profesional {mode === "parallel" ? "preferido" : ""}<select className={field} value={barberId ?? ""} onChange={(event) => { setBarberId(event.target.value || null); clearPlans(); }}><option value="">Cualquiera disponible</option>{professionals.map((professional) => <option key={professional.id} value={professional.id}>{professional.name}</option>)}</select></label>
      </fieldset></section>
      <section className={section}><Step number={3} title="Día y hora" />
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <label>Día<input className={field} type="date" min={today} max={last} value={date} onChange={(event) => { setDate(event.target.value); clearPlans(); }} /></label>
      </fieldset>
      <button type="button" className={button + " mt-3"} disabled={busy || !date} onClick={() => void consult()}>{busy ? "Consultando…" : "Consultar horarios del grupo"}</button>
      {!!plans.length && <fieldset className="mt-3 flex flex-wrap gap-2" disabled={busy}><legend>Horas disponibles</legend>{plans.map((plan) => <button key={plan.start} type="button" aria-pressed={selected?.start === plan.start} className={button + (selected?.start === plan.start ? " border-gold-on-light" : "")} onClick={() => setSelected(plan)}>{formatTime(plan.start)}</button>)}</fieldset>}</section>
      {selected && <section className={section + " space-y-3"}>
        <ul className="rounded-lg border border-border p-3 text-sm">{selected.members.map((member, index) => <li key={index}>{member.name} · {formatTime(member.start)}–{formatTime(member.end)} · {member.duration} min</li>)}</ul>
        <label className="block">Nombre del grupo<input className={field} required minLength={2} maxLength={60} value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label className="block">Celular del cliente (opcional)<input className={field} type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} /></label>
        <button type="submit" className={button + " bg-gold text-black"} disabled={busy}>Confirmar grupo</button>
      </section>}
      {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
      {saved && <p role="status">Grupo registrado. <Link href={`/panel?vista=dia&dia=${date}`} className="underline">Ver en Agenda</Link></p>}
    </form>;
}
