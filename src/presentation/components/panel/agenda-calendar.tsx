"use client";

import { ChevronDown, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type CSSProperties } from "react";
import type { CalendarAgenda, PersonalCalendarItem } from "@/application/use-cases/agenda/get-agenda";
import type { AppointmentStatus } from "@/core/entities/appointment";
import { shopDateOf } from "@/core/scheduling/availability";
import { shiftPeriod, weeks } from "@/presentation/lib/days";
import { formatDayParts, formatTime } from "@/presentation/lib/format";
import { attendanceInterval, attendanceWasClipped, CAL_PX_PER_MINUTE, freeGaps, gridHours, isOperational, limaMinuteOfDay, placeDay, type Interval } from "@/presentation/lib/timeline";
import { cn } from "@/presentation/lib/utils";
import { STATUS } from "./appointment-status";

type View = CalendarAgenda["view"];
type Open = (id: string, anchor?: HTMLElement) => void;

const DONE = "border-status-done-border bg-status-done-bg text-status-done-text";
// Colores de Stitch: la etiqueta de cada cita dice el estado en palabras; el color solo lo refuerza.
const LOOK: Record<AppointmentStatus, string> = {
  CONFIRMED: "border-status-confirmed-border bg-status-confirmed-bg text-status-confirmed-text",
  PENDING: "border-status-pending-border bg-status-pending-bg text-status-pending-text",
  IN_PROGRESS: "border-gold bg-status-pending-bg text-status-pending-text",
  AT_RISK: "border-2 border-status-risk-text bg-status-risk-bg text-status-risk-text",
  COMPLETED: DONE,
  NO_SHOW: DONE,
  CANCELLED: DONE,
  EXPIRED: DONE,
};
const PROFESSIONAL_TONE: Record<string, string> = {
  L: "border-amber-400 bg-amber-100 text-amber-950",
  K: "border-teal-300 bg-teal-100 text-teal-950",
  M: "border-sky-300 bg-sky-100 text-sky-950",
  J: "border-rose-300 bg-rose-100 text-rose-950",
};

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MONTH_HEADERS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const VIEWS: { view: View; label: string }[] = [
  { view: "dia", label: "Día" },
  { view: "semana", label: "Semana" },
  { view: "mes", label: "Mes" },
];
const PERIOD = {
  dia: ["Día anterior", "Día siguiente"],
  semana: ["Semana anterior", "Semana siguiente"],
  mes: ["Mes anterior", "Mes siguiente"],
} as const;

const href = (view: View, date?: string, path = "/panel") => `${path}?vista=${view}${date ? `&dia=${date}` : ""}`;
const motion = "transition-colors duration-150 motion-reduce:transition-none";
const focus = "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-gold-on-light";
const pill = `inline-flex min-h-11 cursor-pointer items-center justify-center rounded-sm border border-light-outline bg-light-canvas px-3 font-label text-label-lg ${motion} hover:bg-light-card hover:border-gold-on-light ${focus}`;

function title(view: View, date: string, days: readonly string[]): string {
  const month = (d: string) => MONTHS[Number(d.slice(5, 7)) - 1];
  if (view === "dia") return `${Number(date.slice(8))} de ${month(date)} de ${date.slice(0, 4)}`;
  // Una semana que cruza de mes lleva el de su mitad, como en el calendario de Apple.
  const ref = view === "semana" ? days[Math.floor(days.length / 2)] : date;
  return `${month(ref)} ${ref.slice(0, 4)}`;
}

/** Tramo de un instante recortado a un día de Lima, en minutos (0–1440); null si no lo toca. */
function dayMinutes(date: string, iv: Interval): [number, number] | null {
  const midnight = Date.parse(`${date}T00:00:00-05:00`);
  const [s, e] = [Math.max(0, (Date.parse(iv.start) - midnight) / 60_000), Math.min(1440, (Date.parse(iv.end) - midnight) / 60_000)];
  return e > s ? [s, e] : null;
}

export function professionalInitials(name: string): string {
  return Array.from(name.trim())[0]?.toUpperCase() || "—";
}

function EventButton(props: { item: PersonalCalendarItem; onOpen?: Open; label?: boolean; detail?: boolean; compact?: boolean; className?: string; style?: CSSProperties }) {
  const { item } = props;
  const interval = attendanceInterval(item);
  const time = formatTime(interval.start);
  const actualMinutes = item.actualEnd ? Math.max(1, Math.round((Date.parse(interval.end) - Date.parse(interval.start)) / 60_000)) : null;
  const { short } = STATUS[item.status];
  const noManualClose = item.autoClosed || attendanceWasClipped(item);
  const label = `${time} ${item.customerName}, ${short} · ${item.barberName}${noManualClose ? " · Sin cierre manual" : ""}${actualMinutes !== null ? ` · ${actualMinutes} min` : ""}`;
  const initial = professionalInitials(item.barberName);
  const shortBlock = Boolean(props.style && actualMinutes !== null && Number(props.style.height) < 24);
  const className = cn("flex min-h-6 min-w-0 items-start gap-1 overflow-hidden rounded-sm border px-0.5 py-0.5 text-left text-xs", !props.compact && "sm:px-1.5", LOOK[item.status], shortBlock && "min-h-0 py-0 text-[10px] leading-[10px]", props.className);
  const content = (
    <>
      {props.onOpen && <span aria-hidden title={item.barberName}
        className={cn("inline-flex min-w-4 shrink-0 items-center justify-center rounded-sm border px-0.5 text-[10px] font-bold leading-4", PROFESSIONAL_TONE[initial] ?? "border-stone-300 bg-stone-100 text-stone-900")}>
        {initial}
      </span>}
      <span className="min-w-0 flex-1 font-bold">
        <span className="block truncate">
          <span className="tabular-nums">{time}</span> {item.customerName} {actualMinutes !== null && <span className="font-normal">· {actualMinutes} min</span>} {item.groupLabel && <span className="font-normal">· {item.groupLabel}</span>} {noManualClose && <span className="font-normal">· Sin cierre manual</span>}
        </span>
        {props.detail && (
          <span aria-hidden className="block truncate font-normal">
            {item.services.join(", ")} · {item.barberName}
          </span>
        )}
      </span>
      {props.label && (
        <span aria-hidden className="mt-px hidden shrink-0 text-[10px] sm:inline">
          · {short}
        </span>
      )}
    </>
  );
  return props.onOpen
    ? <button type="button" aria-label={label} onClick={(event) => props.onOpen?.(item.id, event.currentTarget)}
        style={props.style} className={cn(className, "cursor-pointer", motion, "hover:border-gold-on-light", focus)}>{content}</button>
    : <div role="group" aria-label={label} style={props.style} className={className}>{content}</div>;
}

const dayOf = (item: PersonalCalendarItem) => shopDateOf(new Date(attendanceInterval(item).start));

function TimeGrid(props: { agenda: CalendarAgenda; items: PersonalCalendarItem[]; barber: string | null; gapsFor: string | null; today: string; onOpen?: Open }) {
  const { agenda, items, today } = props;
  const [now, setNow] = useState<string>();
  useEffect(() => {
    // Tras montar, para que servidor y cliente pinten lo mismo al hidratar.
    const tick = () => setNow(new Date().toISOString());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);

  // shortcut: los bloqueos no ensanchan la grilla (uno de todo el día la llevaría a 24 h); se recortan a ella.
  const waiting = (agenda.waiting ?? []).filter((item) => !props.barber || item.barberName === props.barber);
  const grid = gridHours([...agenda.open, ...items.map(attendanceInterval), ...waiting]);
  const height = (grid.endMinute - grid.startMinute) * CAL_PX_PER_MINUTE;
  const hours = Array.from({ length: (grid.endMinute - grid.startMinute) / 60 + 1 }, (_, i) => grid.startMinute / 60 + i);
  const blocks = agenda.blocks.filter((b) => !props.barber || b.barberName === props.barber);
  const nowMinute = now ? limaMinuteOfDay(now) : -1;
  const px = (minute: number) => (minute - grid.startMinute) * CAL_PX_PER_MINUTE;
  const shade = (s: number, e: number, cls: string, key: string) => {
    const [from, to] = [Math.max(s, grid.startMinute), Math.min(e, grid.endMinute)];
    return to > from ? <div key={key} aria-hidden style={{ top: px(from), height: (to - from) * CAL_PX_PER_MINUTE }} className={cn("absolute inset-x-0", cls)} /> : null;
  };

  return (
    <div role="region" aria-label="Grilla de horario" tabIndex={0} className="max-w-full min-w-0 overflow-x-auto focus-visible:outline-2 focus-visible:outline-gold-on-light rounded-b-md border border-t-0 border-light-outline bg-light-card">
      <div className={cn("flex pb-3", agenda.days.length > 1 && "min-w-[640px]")}>
        <div className="w-12 shrink-0">
          <div className="h-14" />
          <div className="relative" style={{ height }}>
            {hours.map((h) => (
              <span
                key={h}
                aria-hidden
                style={{ top: px(h * 60) }}
                className="absolute right-1 -translate-y-1/2 text-[11px] tabular-nums text-light-muted first:translate-y-0"
              >
                {String(h).padStart(2, "0")}:00
              </span>
            ))}
          </div>
        </div>
        {agenda.days.map((d) => {
          const parts = formatDayParts(d);
          const isToday = d === today;
          const open = agenda.open
            .filter((o) => o.date === d)
            .map((o) => dayMinutes(d, o))
            .filter((m) => m !== null)
            .sort((a, b) => a[0] - b[0]);
          const closingMinute = open.length ? Math.max(...open.map(([, end]) => end)) : null;
          // Lo que queda fuera de los tramos abiertos de ese día está cerrado.
          const closed: [number, number][] = [];
          let cursor = grid.startMinute;
          for (const [s, e] of open) {
            if (s > cursor) closed.push([cursor, s]);
            cursor = Math.max(cursor, e);
          }
          if (cursor < grid.endMinute) closed.push([cursor, grid.endMinute]);
          // Huecos libres (solo con un barbero a la vista): lo abierto, desde ahora si es hoy, menos sus citas y bloqueos.
          // AT_RISK no ocupa: esa hora se puede tomar.
          const gaps = props.gapsFor
            ? freeGaps(
                agenda.open.filter((o) => o.date === d).map((o) => (isToday && now && o.start < now ? { ...o, start: now < o.end ? now : o.end } : o)),
                [
                  ...agenda.items.filter((i) => i.barberName === props.gapsFor && ["PENDING", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "NO_SHOW"].includes(i.status)).map(attendanceInterval),
                  ...agenda.blocks.filter((b) => b.barberName === props.gapsFor),
                  ...waiting.filter((item) => item.barberName === props.gapsFor),
                ],
              )
            : [];
          return (
            <div key={d} className="min-w-0 flex-1 border-l border-light-outline">
              <div className="flex h-14 flex-col items-center justify-center text-xs text-light-muted">
                <span className="capitalize">{parts.weekday}</span>
                <span className={cn("flex size-7 items-center justify-center rounded-full text-sm", isToday && "bg-gold font-semibold text-on-gold")}>
                  {parts.day}
                </span>
              </div>
              <div
                className="relative"
                style={{
                  height,
                  backgroundImage: `repeating-linear-gradient(to bottom, var(--color-light-outline) 0 1px, transparent 1px ${60 * CAL_PX_PER_MINUTE}px)`,
                }}
              >
                {closed.map(([s, e], i) => shade(s, e, "bg-light-outline/40", `c${i}`))}
                {blocks.map((b, i) => {
                  const m = dayMinutes(d, b);
                  return m && shade(m[0], m[1], "bg-light-outline/80", `b${i}`);
                })}
                {gaps.map((g, i) => {
                  const m = dayMinutes(d, g);
                  const [from, to] = m ? [Math.max(m[0], grid.startMinute), Math.min(m[1], grid.endMinute)] : [0, 0];
                  return (
                    to > from && (
                      <div
                        key={`g${i}`}
                        aria-hidden
                        style={{ top: px(from) + 1, height: (to - from) * CAL_PX_PER_MINUTE - 2 }}
                        className="pointer-events-none absolute inset-x-1 rounded-sm border border-dashed border-light-outline bg-light-canvas px-1.5 py-0.5 text-[11px] text-light-muted"
                      >
                        Libre
                      </div>
                    )
                  );
                })}
                {placeDay([...items.filter((i) => dayOf(i) === d), ...waiting.filter((i) => shopDateOf(new Date(i.start)) === d)], grid).map(({ item, top, height: h, lane, lanes }) => (
                  "durationMinutes" in item ? <div key={item.id} role="group" aria-label={`En espera ${item.customerName} · ${item.barberName}`} className="absolute z-10 overflow-hidden rounded-sm border border-dashed border-amber-500 bg-amber-50 p-1 text-xs text-amber-950" style={{ top, height: h, left: `calc(${(lane / lanes) * 100}% + 1px)`, width: `calc(${100 / lanes}% - 2px)` }}>En espera · {item.customerName} · {item.barberName} (~{item.durationMinutes} min)</div> : <EventButton
                    key={item.id}
                    item={item}
                    onOpen={props.onOpen}
                    label={agenda.view === "dia"}
                    detail={agenda.view === "dia" && h >= 44}
                    compact={agenda.view !== "dia" || lanes > 1}
                    style={{ top, height: h, left: `calc(${(lane / lanes) * 100}% + 1px)`, width: `calc(${100 / lanes}% - 2px)` }}
                    className="absolute z-10"
                  />
                ))}
                {closingMinute !== null && closingMinute >= grid.startMinute && closingMinute <= grid.endMinute && <div style={{ top: px(closingMinute) }} className="pointer-events-none absolute inset-x-0 z-0 border-t border-dashed border-light-muted">
                  <span className="absolute right-1 -top-5 rounded bg-light-card px-1 text-[10px] font-semibold text-light-muted">Cierre {String(Math.floor(closingMinute / 60)).padStart(2, "0")}:{String(closingMinute % 60).padStart(2, "0")}</span>
                </div>}
                {isToday && nowMinute >= grid.startMinute && nowMinute <= grid.endMinute && (
                  <div aria-hidden style={{ top: px(nowMinute) }} className="pointer-events-none absolute inset-x-0 z-0 h-0.5 bg-gold-on-light">
                    <span className="absolute -top-[3px] -left-1 size-2 rounded-full bg-gold-on-light" />
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function MonthGrid(props: { agenda: CalendarAgenda; items: PersonalCalendarItem[]; date: string; today: string; onOpen?: Open }) {
  return (
    <div className="rounded-b-md border border-t-0 border-light-outline bg-light-card">
      <div className="grid grid-cols-7 border-b border-light-outline text-center text-[11px] text-light-muted">
        {MONTH_HEADERS.map((h) => (
          <span key={h} className="py-1">
            {h}
          </span>
        ))}
      </div>
      {weeks(props.agenda.days).map((week) => (
        <div key={week[0]} className="grid grid-cols-7 border-b border-light-outline last:border-b-0">
          {week.map((d) => {
            const day = props.items.filter((i) => dayOf(i) === d);
            return (
              <div key={d} className="min-h-20 min-w-0 space-y-0.5 overflow-hidden border-l border-light-outline p-0.5 first:border-l-0">
                <span
                  className={cn(
                    "flex size-6 items-center justify-center rounded-full text-xs",
                    d === props.today ? "bg-gold font-semibold text-on-gold" : d.slice(0, 7) === props.date.slice(0, 7) ? "text-on-light-card" : "text-light-muted",
                  )}
                >
                  {Number(d.slice(8))}
                </span>
                {day.slice(0, 3).map((item) => (
                  <EventButton key={item.id} item={item} onOpen={props.onOpen} compact className="w-full" />
                ))}
                {day.length > 3 && (
                  <Link href={href("dia", d)} className={cn("block rounded px-1 text-[11px] text-gold-on-light underline", focus)}>
                    +{day.length - 3} más
                  </Link>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** Calendario Día/Semana/Mes: barra superior, grilla (o mes) y ficha de la cita al tocarla. */
export function AgendaCalendar(props: { agenda: CalendarAgenda; date: string; today: string; onOpen?: Open }) {
  const { agenda, date, today } = props;
  const { view } = agenda;
  const [chosen, setChosen] = useState<string | null>(null);
  // Solo hay filtro con más de un barbero activo, tengan o no citas.
  const barbers = agenda.activeBarbers.length > 1 ? agenda.activeBarbers : [];
  const barber = chosen && barbers.includes(chosen) ? chosen : null;
  const shown = agenda.items.filter((i) => !barber || i.barberName === barber);
  const operational = shown.filter((i) => isOperational(i.status));
  const closed = shown.filter((i) => !isOperational(i.status));
  const [before, after] = PERIOD[view];
  const path = props.onOpen ? "/panel" : "/panel/mi-calendario";

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-t-md border border-light-outline bg-light-card px-3 py-2.5 sm:min-h-[52px] sm:px-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 id="agenda-dia" className="font-headline text-2xl leading-tight first-letter:uppercase">
            {title(view, date, agenda.days)}
          </h2>
          <nav aria-label="Cambiar de día" className="flex items-center gap-1">
            <Link href={href(view, shiftPeriod(view, date, -1), path)} aria-label={before} className={pill}>
              <ChevronLeft aria-hidden className="size-4" />
            </Link>
            {!agenda.days.includes(today) && (
              <Link href={href(view, undefined, path)} className={pill}>
                Hoy
              </Link>
            )}
            <Link href={href(view, shiftPeriod(view, date, 1), path)} aria-label={after} className={pill}>
              <ChevronRight aria-hidden className="size-4" />
            </Link>
          </nav>
          <nav aria-label="Vista" className="flex rounded-sm border border-light-outline bg-light-canvas p-0.5">
            {VIEWS.filter((v) => props.onOpen || v.view !== "mes").map((v) => (
              <Link
                key={v.view}
                href={href(v.view, date, path)}
                aria-current={v.view === view ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-11 cursor-pointer items-center rounded-sm px-3 font-label text-label-lg",
                  motion,
                  focus,
                  v.view === view ? "bg-dark-canvas text-on-dark-canvas" : "text-light-muted hover:text-on-light-card",
                )}
              >
                {v.label}
              </Link>
            ))}
          </nav>
        </div>
        {props.onOpen && <div className="flex flex-wrap items-center gap-2">
          {barbers.length > 1 && (
            <div role="group" aria-label="Ver la agenda de" className="flex flex-wrap gap-1">
              {[null, ...barbers].map((name) => (
                <button
                  key={name ?? ""}
                  type="button"
                  aria-pressed={barber === name}
                  onClick={() => setChosen(name)}
                  className={cn(pill, "aria-pressed:border-dark-canvas aria-pressed:bg-dark-canvas aria-pressed:text-on-dark-canvas")}
                >
                  {name ?? "Todos"}
                </button>
              ))}
            </div>
          )}
          <Link
            href={`/panel/reservar?dia=${date}`}
            className={cn(
              "inline-flex min-h-10 shrink-0 items-center justify-center gap-gutter-xs rounded-sm bg-gold px-4 font-label text-label-lg text-on-gold hover:opacity-90",
              motion,
              focus,
            )}
          >
            <Plus aria-hidden className="size-4" />
            Nueva cita
          </Link>
        </div>}
      </div>

      {view === "mes" ? (
        <MonthGrid agenda={agenda} items={operational} date={date} today={today} onOpen={props.onOpen} />
      ) : (
        <TimeGrid agenda={agenda} items={operational} barber={barber} gapsFor={view === "dia" ? (barber ?? (agenda.activeBarbers.length === 1 ? agenda.activeBarbers[0] : null)) : null} today={today} onOpen={props.onOpen} />
      )}

      {view === "dia" && agenda.items.length === 0 && !agenda.waiting?.length && <p className="mt-4 text-light-muted">No hay citas este día.</p>}
      {view === "dia" && closed.length > 0 && (
        // Canceladas y vencidas, plegadas bajo la grilla (el heading y los botones siguen en el árbol de accesibilidad).
        <details className="group mt-4 rounded-md border border-light-outline bg-light-card">
          <summary className={cn("flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-md px-4 py-3 text-light-muted hover:text-on-light-card", motion, focus)}>
            <h3 className="font-title text-title-md">Canceladas y vencidas ({closed.length})</h3>
            <ChevronDown aria-hidden className="size-5 transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none" />
          </summary>
          <ul className="flex flex-wrap gap-2 border-t border-light-outline px-4 pt-3 pb-4">
            {closed.map((item) => (
              <li key={item.id}>
                <EventButton item={item} onOpen={props.onOpen} label className="min-h-8 items-center" />
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
