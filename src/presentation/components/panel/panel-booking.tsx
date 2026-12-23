"use client";

import { ArrowLeft, CalendarCheck2, Check, Clock, Sparkles, UserRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { AREA_LABEL, coversArea, ownerLast, SERVICE_AREAS, type Barber, type Service, type ServiceArea } from "@/core/entities/catalog";
import { turnDurationMinutes } from "@/core/scheduling/turn-duration";
import { ANY_BARBER } from "@/presentation/lib/booking-flow";
import { groupByDayPart } from "@/presentation/lib/days";
import { formatDayParts, formatLongDate, formatPrice, formatTime } from "@/presentation/lib/format";
import { cn } from "@/presentation/lib/utils";

export interface PanelDayOption {
  date: string;
  closed: boolean;
}

export interface PanelSlotsResult {
  slots: string[];
  immediateIso?: string;
  closed: boolean;
  error?: string;
  alternatives?: {
    otherBarbers: { barberId: string; name: string; count: number }[];
    nextDate?: string;
  };
}

export type GetPanelSlotsAction = (input: {
  serviceIds: string[];
  barberId: string | null;
  date: string;
}) => Promise<PanelSlotsResult>;

export type PanelBookingState =
  | { status: "idle" }
  | { status: "error"; message: string; fieldErrors?: Record<string, string | undefined>; slotTaken?: boolean }
  | {
      status: "ok";
      start: string;
      date: string;
      barberName: string;
      customerName: string;
      services: string[];
      totalCents: number;
    };

export type CreatePanelAppointmentAction = (prev: PanelBookingState, form: FormData) => Promise<PanelBookingState>;

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-on-light";
const FIELD = cn(
  "h-11 w-full rounded-sm border border-light-outline bg-light-canvas px-3 text-sm text-on-light-card aria-invalid:border-destructive-text",
  FOCUS,
);

function shortDate(date: string) {
  const { weekday, day, month } = formatDayParts(date);
  return `${weekday} ${day} ${month}`;
}

/**
 * Reserva manual en una sola pantalla al estilo Stitch para el panel del barbero:
 * servicio → profesional → día y horas libres verificadas → nombre y celular opcional.
 */
export function PanelBooking(props: {
  services: Service[];
  barbers: Barber[];
  days: PanelDayOption[];
  initialDate: string;
  initialSlots: PanelSlotsResult;
  loadSlots: GetPanelSlotsAction;
  createAction: CreatePanelAppointmentAction;
}) {
  const areasWithServices = SERVICE_AREAS.filter((a) => props.services.some((s) => (s.area ?? "barberia") === a));
  const initialArea: ServiceArea = areasWithServices[0] ?? "barberia";
  const firstService = props.services.find((s) => (s.area ?? "barberia") === initialArea);

  const [area, setArea] = useState<ServiceArea>(initialArea);
  const [serviceIds, setServiceIds] = useState<string[]>(firstService ? [firstService.id] : []);
  const [barberChoice, setBarberChoice] = useState<string>(ANY_BARBER);
  const [date, setDate] = useState<string>(props.initialDate);
  const [slotsData, setSlotsData] = useState<PanelSlotsResult>(props.initialSlots);
  const [selectedStart, setSelectedStart] = useState<string>(props.initialSlots.slots[0] ?? "");
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [state, setState] = useState<PanelBookingState>({ status: "idle" });
  const [submitting, startSubmit] = useTransition();
  const requestSeq = useRef(0);

  const areaServices = props.services.filter((s) => (s.area ?? "barberia") === area);
  const areaBarbers = ownerLast(props.barbers.filter((b) => coversArea(b, area)));
  const chosenServices = props.services.filter((s) => serviceIds.includes(s.id));
  const totalMinutes = chosenServices.length ? turnDurationMinutes(chosenServices.reduce((sum, s) => sum + s.durationMinutes, 0), area) : 0;
  const totalCents = chosenServices.reduce((sum, s) => sum + s.priceCents, 0);
  const chosenBarber = areaBarbers.find((b) => b.id === barberChoice);
  const dayButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    dayButtonRef.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [date]);

  async function refreshSlots(nextServices: string[], nextBarber: string, nextDate: string) {
    if (nextServices.length === 0) {
      setSlotsData({ slots: [], closed: false });
      setSelectedStart("");
      return;
    }
    const seq = ++requestSeq.current;
    setLoadingSlots(true);
    try {
      const res = await props.loadSlots({
        serviceIds: nextServices,
        barberId: nextBarber === ANY_BARBER ? null : nextBarber,
        date: nextDate,
      });
      if (seq !== requestSeq.current) return;
      setSlotsData(res);
      setSelectedStart((prev) => (prev && res.slots.includes(prev) ? prev : (res.slots[0] ?? "")));
    } finally {
      if (seq === requestSeq.current) setLoadingSlots(false);
    }
  }

  function changeArea(nextArea: ServiceArea) {
    if (nextArea === area) return;
    const first = props.services.find((s) => (s.area ?? "barberia") === nextArea);
    const nextServices = first ? [first.id] : [];
    setArea(nextArea);
    setServiceIds(nextServices);
    setBarberChoice(ANY_BARBER);
    void refreshSlots(nextServices, ANY_BARBER, date);
  }

  function toggleService(id: string) {
    const exists = serviceIds.includes(id);
    const nextServices = exists ? serviceIds.filter((x) => x !== id) : serviceIds.length < 5 ? [...serviceIds, id] : serviceIds;
    setServiceIds(nextServices);
    void refreshSlots(nextServices, barberChoice, date);
  }

  function selectBarber(nextBarber: string) {
    setBarberChoice(nextBarber);
    void refreshSlots(serviceIds, nextBarber, date);
  }

  function selectDate(nextDate: string) {
    setDate(nextDate);
    void refreshSlots(serviceIds, barberChoice, nextDate);
  }

  const showConfirmation = state.status === "ok";

  if (props.services.length === 0) {
    return (
      <>
        <Header date={date} />
        <section className="mt-4 rounded-md border border-light-outline bg-light-card p-6 text-on-light-card">
          <h2 className="font-heading text-2xl">Aún no hay servicios visibles</h2>
          <p className="mt-2 text-sm text-light-muted">
            Para registrar una cita necesitas al menos un servicio visible con precio mayor a S/ 0.
          </p>
          <Link
            href="/panel/servicios"
            className={cn(
              "mt-4 inline-flex min-h-10 items-center rounded-sm bg-gold px-4 text-sm font-semibold text-on-gold hover:opacity-90",
              FOCUS,
            )}
          >
            Ir a Servicios
          </Link>
        </section>
      </>
    );
  }

  if (showConfirmation) {
    return (
      <>
        <Header date={state.date} />
        <section
          aria-live="polite"
          className="mt-4 max-w-xl rounded-md border border-light-outline bg-light-card p-5 text-on-light-card sm:p-6"
        >
          <div className="flex items-center gap-2 text-status-confirmed-text">
            <CalendarCheck2 className="size-5 shrink-0" aria-hidden="true" />
            <span className="rounded-sm border border-status-confirmed-border bg-status-confirmed-bg px-2.5 py-0.5 font-label text-label-sm uppercase">
              Cita confirmada
            </span>
          </div>
          <h2 className="mt-3 font-headline text-headline-md leading-tight">{state.customerName}</h2>
          <p className="mt-2 first-letter:uppercase">
            {formatLongDate(state.start)} · <span className="font-semibold tabular-nums">{formatTime(state.start)}</span>
          </p>
          <p className="mt-1 text-sm text-light-muted">
            {state.services.join(" + ")} con {state.barberName} ·{" "}
            <span className="font-semibold text-on-light-card tabular-nums">{formatPrice(state.totalCents)}</span>
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Link
              href={`/panel?vista=dia&dia=${state.date}`}
              className={cn(
                "inline-flex min-h-11 items-center justify-center rounded-sm bg-gold px-4 font-label text-label-lg text-on-gold hover:opacity-90",
                FOCUS,
              )}
            >
              Ver en la agenda
            </Link>
            <button
              type="button"
              onClick={() => {
                setState({ status: "idle" });
                setName("");
                setPhone("");
                void refreshSlots(serviceIds, barberChoice, date);
              }}
              className={cn(
                "inline-flex min-h-11 cursor-pointer items-center justify-center rounded-sm border border-light-outline bg-light-canvas px-4 font-label text-label-lg text-on-light-card hover:border-gold-on-light",
                FOCUS,
              )}
            >
              Registrar otra cita
            </button>
          </div>
        </section>
      </>
    );
  }

  const errors = state.status === "error" ? (state.fieldErrors ?? {}) : {};
  const canSubmit = chosenServices.length > 0 && Boolean(selectedStart) && !loadingSlots && !submitting;

  return (
    <>
      <Header date={date} />
      <p className="mt-3 text-sm text-light-muted">
        Registra citas manuales o atenciones de paso verificando las horas libres reales. Nacen confirmadas al instante.
      </p>

      <form
        aria-label="Reservar cita manual"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          startSubmit(async () => {
            const result = await props.createAction(state, form);
            setState(result);
            if (result.status === "error" && result.slotTaken) {
              await refreshSlots(serviceIds, barberChoice, date);
            }
          });
        }}
        className="mt-4 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]"
      >
        <input type="hidden" name="barberId" value={barberChoice} />
        <input type="hidden" name="start" value={selectedStart} />
        {serviceIds.map((id) => (
          <input key={id} type="hidden" name="serviceIds" value={id} />
        ))}

        <div className="min-w-0 space-y-4">
          {/* 1. Servicios */}
          <section className="rounded-md border border-light-outline bg-light-card p-4 text-on-light-card sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-eyebrow text-label-sm text-gold-on-light uppercase">Paso 1</p>
                <h2 className="font-title text-title-lg">Servicio</h2>
              </div>
              {areasWithServices.length > 1 && (
                <div role="group" aria-label="Área del servicio" className="inline-flex flex-wrap rounded-sm border border-light-outline bg-light-canvas p-0.5">
                  {areasWithServices.map((a) => (
                    <button
                      key={a}
                      type="button"
                      aria-pressed={area === a}
                      onClick={() => changeArea(a)}
                      className={cn(
                        "min-h-9 cursor-pointer rounded-sm px-3 text-sm font-semibold transition-colors duration-150 motion-reduce:transition-none",
                        FOCUS,
                        area === a ? "bg-dark-canvas text-on-dark-canvas" : "text-light-muted hover:text-on-light-card",
                      )}
                    >
                      {AREA_LABEL[a]}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {areaServices.map((s) => {
                const checked = serviceIds.includes(s.id);
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      aria-pressed={checked}
                      onClick={() => toggleService(s.id)}
                      className={cn(
                        "flex min-h-14 w-full cursor-pointer items-center justify-between gap-3 rounded-sm border p-3 text-left transition-colors duration-150 motion-reduce:transition-none",
                        FOCUS,
                        checked
                          ? "border-gold-on-light bg-status-pending-bg/60 text-on-light-card"
                          : "border-light-outline bg-light-canvas text-on-light-card hover:border-gold-on-light",
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block font-semibold wrap-anywhere">{s.name}</span>
                        <span className="block text-xs text-light-muted tabular-nums">{turnDurationMinutes(s.durationMinutes, area)} min</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        <span className="text-sm font-semibold tabular-nums">{formatPrice(s.priceCents)}</span>
                        <span
                          aria-hidden="true"
                          className={cn(
                            "grid size-5 place-items-center rounded-sm border",
                            checked ? "border-dark-canvas bg-dark-canvas text-gold" : "border-light-outline bg-light-card",
                          )}
                        >
                          {checked && <Check className="size-3.5" />}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {chosenServices.length === 0 && (
              <p role="alert" className="mt-2 text-sm text-destructive-text">
                Marca al menos un servicio para ver las horas libres.
              </p>
            )}
          </section>

          {/* 2. Profesional */}
          <section className="rounded-md border border-light-outline bg-light-card p-4 text-on-light-card sm:p-5">
            <p className="font-eyebrow text-label-sm text-gold-on-light uppercase">Paso 2</p>
            <h2 className="font-title text-title-lg">{area === "spa" ? "Estilista" : "Barbero"}</h2>
            <div role="group" aria-label="Elegir profesional" className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={barberChoice === ANY_BARBER}
                onClick={() => selectBarber(ANY_BARBER)}
                className={cn(
                  "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-sm border px-3.5 text-sm font-semibold transition-colors duration-150 motion-reduce:transition-none",
                  FOCUS,
                  barberChoice === ANY_BARBER
                    ? "border-dark-canvas bg-dark-canvas text-on-dark-canvas"
                    : "border-light-outline bg-light-canvas text-on-light-card hover:border-gold-on-light",
                )}
              >
                <Sparkles className="size-4 shrink-0" aria-hidden="true" />
                Sin preferencia
              </button>
              {areaBarbers.map((b) => {
                const selected = barberChoice === b.id;
                return (
                  <button
                    key={b.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => selectBarber(b.id)}
                    className={cn(
                      "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-sm border px-3.5 text-sm font-semibold transition-colors duration-150 motion-reduce:transition-none",
                      FOCUS,
                      selected
                        ? "border-dark-canvas bg-dark-canvas text-on-dark-canvas"
                        : "border-light-outline bg-light-canvas text-on-light-card hover:border-gold-on-light",
                    )}
                  >
                    <UserRound className="size-4 shrink-0" aria-hidden="true" />
                    <span>{b.name}</span>
                    {b.isOwner && (
                      <span
                        className={cn(
                          "rounded-sm px-1.5 py-0.5 text-[11px] tracking-wider uppercase",
                          selected ? "bg-gold text-on-gold" : "bg-dark-canvas text-gold",
                        )}
                      >
                        Dueño
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          {/* 3. Día y hora libre */}
          <section className="rounded-md border border-light-outline bg-light-card p-4 text-on-light-card sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-eyebrow text-label-sm text-gold-on-light uppercase">Paso 3</p>
                <h2 className="font-title text-title-lg">Día y hora disponible</h2>
              </div>
              {loadingSlots && (
                <span aria-live="polite" className="text-xs font-semibold text-gold-on-light">
                  Verificando agenda…
                </span>
              )}
            </div>

            <ul
              aria-label="Elegir día"
              className="mt-3 flex snap-x gap-1.5 overflow-x-auto pb-2"
            >
              {props.days.map((d) => {
                const { weekday, day, month } = formatDayParts(d.date);
                const selected = d.date === date;
                return (
                  <li key={d.date} className="snap-start">
                    <button
                      ref={selected ? dayButtonRef : undefined}
                      type="button"
                      disabled={d.closed}
                      aria-pressed={selected}
                      onClick={() => selectDate(d.date)}
                      className={cn(
                        "flex min-h-16 w-15 shrink-0 flex-col items-center justify-center rounded-sm border px-1 text-center transition-colors duration-150 motion-reduce:transition-none",
                        FOCUS,
                        d.closed
                          ? "cursor-not-allowed border-light-outline/60 bg-light-canvas/60 text-light-muted opacity-60"
                          : selected
                            ? "cursor-pointer border-dark-canvas bg-dark-canvas text-on-dark-canvas"
                            : "cursor-pointer border-light-outline bg-light-canvas text-on-light-card hover:border-gold-on-light",
                      )}
                    >
                      <span className="text-[11px] capitalize">{weekday}</span>
                      <span className="font-heading text-xl leading-tight tabular-nums">{day}</span>
                      <span className="text-[11px]">{d.closed ? "cerrado" : month}</span>
                    </button>
                  </li>
                );
              })}
            </ul>

            <div aria-live="polite" className="mt-4 space-y-4">
              {slotsData.error && (
                <p role="alert" className="text-sm text-destructive-text">
                  {slotsData.error}
                </p>
              )}

              {chosenServices.length > 0 &&
                groupByDayPart(slotsData.slots).map((part) => (
                  <div key={part.label}>
                    <h3 className="mb-2 text-xs font-semibold tracking-wider text-light-muted uppercase">{part.label}</h3>
                    <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5">
                      {part.slots.map((iso) => {
                        const active = iso === selectedStart;
                        const isImmediate = iso === slotsData.immediateIso;
                        return (
                          <li key={iso}>
                            <button
                              type="button"
                              aria-pressed={active}
                              onClick={() => setSelectedStart(iso)}
                              className={cn(
                                "flex min-h-11 w-full cursor-pointer flex-col items-center justify-center rounded-sm border px-2 py-1 text-sm font-semibold tabular-nums transition-colors duration-150 motion-reduce:transition-none",
                                FOCUS,
                                active
                                  ? "border-gold-on-light bg-gold text-on-gold"
                                  : "border-light-outline bg-light-canvas text-on-light-card hover:border-gold-on-light",
                              )}
                            >
                              <span>{formatTime(iso)}</span>
                              {isImmediate && <span className="text-[10px] font-semibold uppercase">Ahora</span>}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}

              {chosenServices.length > 0 && !loadingSlots && slotsData.slots.length === 0 && !slotsData.error && (
                <div className="rounded-sm border border-light-outline bg-light-canvas p-3.5 text-sm">
                  <p className="font-semibold text-on-light-card">
                    {slotsData.closed
                      ? "Ese día la barbería está cerrada."
                      : `No quedan horas libres ese día${chosenBarber ? ` con ${chosenBarber.name}` : ""}.`}
                  </p>
                  {slotsData.alternatives && slotsData.alternatives.otherBarbers.length > 0 && (
                    <div className="mt-2.5">
                      <p className="text-xs text-light-muted">Disponibles ese mismo día:</p>
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        {slotsData.alternatives.otherBarbers.map((b) => (
                          <button
                            key={b.barberId}
                            type="button"
                            onClick={() => selectBarber(b.barberId)}
                            className={cn(
                              "inline-flex min-h-9 cursor-pointer items-center rounded-sm border border-light-outline bg-light-card px-3 text-xs font-semibold hover:border-gold-on-light",
                              FOCUS,
                            )}
                          >
                            {b.name} ({b.count} {b.count === 1 ? "hora" : "horas"})
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {slotsData.alternatives?.nextDate && (
                    <button
                      type="button"
                      onClick={() => selectDate(slotsData.alternatives!.nextDate!)}
                      className={cn("mt-2.5 inline-flex min-h-9 cursor-pointer items-center text-xs font-semibold text-gold-on-light underline underline-offset-2", FOCUS)}
                    >
                      Ir al siguiente día con horas ({shortDate(slotsData.alternatives.nextDate)})
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>

        {/* 4. Cliente y resumen */}
        <aside className="rounded-md border border-light-outline bg-light-card p-4 text-on-light-card sm:p-5 lg:sticky lg:top-4">
          <p className="font-eyebrow text-label-sm text-gold-on-light uppercase">Paso 4</p>
          <h2 className="font-title text-title-lg">Cliente y confirmación</h2>

          <div className="mt-3 space-y-1.5 rounded-sm border border-light-outline bg-light-canvas p-3 text-sm">
            <p className="font-semibold wrap-anywhere">
              {chosenServices.length > 0 ? chosenServices.map((s) => s.name).join(" + ") : "Elige un servicio"}
            </p>
            <p className="flex items-center gap-1.5 text-xs text-light-muted">
              <UserRound className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{chosenBarber ? chosenBarber.name : "Sin preferencia (se asigna libre)"}</span>
            </p>
            <p className="flex items-center gap-1.5 text-xs text-light-muted tabular-nums">
              <Clock className="size-3.5 shrink-0" aria-hidden="true" />
              <span>
                {selectedStart ? `${shortDate(date)} · ${formatTime(selectedStart)} (${totalMinutes} min)` : "Sin hora libre elegida"}
              </span>
            </p>
            <p className="border-t border-light-outline pt-2 text-base font-semibold tabular-nums">
              Total: {formatPrice(totalCents)}
            </p>
          </div>

          <div className="mt-4 space-y-3">
            <div>
              <label htmlFor="panel-booking-name" className="mb-1 block text-sm font-semibold">
                Nombre del cliente
              </label>
              <input
                id="panel-booking-name"
                name="name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej. Carlos Gómez"
                aria-invalid={Boolean(errors.name)}
                aria-describedby={errors.name ? "panel-booking-name-error" : undefined}
                className={FIELD}
              />
              {errors.name && (
                <p id="panel-booking-name-error" className="mt-1 text-xs text-destructive-text">
                  {errors.name}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="panel-booking-phone" className="mb-1 block text-sm font-semibold">
                Celular (opcional)
              </label>
              <input
                id="panel-booking-phone"
                name="phone"
                type="tel"
                inputMode="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="9xx xxx xxx"
                aria-invalid={Boolean(errors.phone)}
                aria-describedby={errors.phone ? "panel-booking-phone-error" : "panel-booking-phone-hint"}
                className={FIELD}
              />
              {errors.phone ? (
                <p id="panel-booking-phone-error" className="mt-1 text-xs text-destructive-text">
                  {errors.phone}
                </p>
              ) : (
                <p id="panel-booking-phone-hint" className="mt-1 text-xs text-light-muted">
                  Si es una atención al paso sin número, puedes dejarlo vacío.
                </p>
              )}
            </div>
          </div>

          {state.status === "error" && (
            <p role="alert" className="mt-3 rounded-sm border border-destructive-border bg-status-risk-bg px-3 py-2 text-xs text-status-risk-text">
              {state.message}
            </p>
          )}

          <button
            type="submit"
            disabled={!canSubmit}
            className={cn(
              "mt-4 inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-sm bg-gold px-4 font-label text-label-lg text-on-gold transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none",
              FOCUS,
            )}
          >
            {submitting ? "Guardando cita…" : "Guardar cita confirmada"}
          </button>
          <p className="mt-2 text-xs text-light-muted">
            Queda confirmada al momento: sin código ni recordatorio automático.
          </p>
        </aside>
      </form>
    </>
  );
}

function Header({ date }: { date: string }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-light-outline bg-light-card px-4 py-2.5 text-on-light-card sm:px-6">
      <h1 className="font-heading text-3xl">Reservar</h1>
      <Link
        href={`/panel?vista=dia&dia=${date}`}
        className={cn(
          "inline-flex min-h-10 items-center gap-1.5 rounded-sm border border-light-outline bg-light-canvas px-3.5 text-sm font-semibold text-on-light-card hover:border-gold-on-light",
          FOCUS,
        )}
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Volver a la agenda
      </Link>
    </header>
  );
}
