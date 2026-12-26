import type { AppointmentStatus } from "@/core/entities/appointment";
import { shopDateOf, shopInstant } from "@/core/scheduling/availability";
import { AUTO_CLOSE_MINUTE } from "@/core/scheduling/turn-autoclose";
import { SHOP_UTC_OFFSET_MINUTES } from "@/core/scheduling/booking-policy";

const OPERATIONAL: ReadonlySet<AppointmentStatus> = new Set(["PENDING", "CONFIRMED", "AT_RISK", "IN_PROGRESS", "COMPLETED", "NO_SHOW"]);

/** Las que van en la grilla; canceladas y vencidas van aparte, para no confundir lo que está en pie. */
export const isOperational = (status: AppointmentStatus) => OPERATIONAL.has(status);

const minutesBetween = (start: string, end: string) => Math.round((Date.parse(end) - Date.parse(start)) / 60_000);

export interface Interval {
  start: string;
  end: string;
}

export type CalendarInterval = Interval & { actualStart?: string; actualEnd?: string; status?: AppointmentStatus; autoClosed?: boolean };

function rawAttendance(item: CalendarInterval): Interval {
  return item.actualStart && item.actualEnd && Date.parse(item.actualEnd) > Date.parse(item.actualStart)
    ? { start: item.actualStart, end: item.actualEnd } : { start: item.start, end: item.end };
}

export function attendanceInterval(item: CalendarInterval): Interval {
  const interval = rawAttendance(item);
  if (!item.actualEnd && item.status !== "COMPLETED" && item.status !== "IN_PROGRESS") return interval;
  const start = Date.parse(interval.start);
  const end = Date.parse(interval.end);
  const closing = shopInstant(shopDateOf(new Date(start)), AUTO_CLOSE_MINUTE).getTime();
  if (end <= closing && end - start <= 240 * 60_000) return interval;
  const estimated = Math.max(1, Math.min(240, minutesBetween(item.start, item.end)));
  return { start: interval.start, end: new Date(Math.max(start + 60_000, Math.min(end, closing, start + estimated * 60_000))).toISOString() };
}

export function attendanceWasClipped(item: CalendarInterval): boolean {
  return Date.parse(attendanceInterval(item).end) < Date.parse(rawAttendance(item).end);
}

/** Escala de la grilla del calendario: 1 px por minuto (60 px por hora). */
export const CAL_PX_PER_MINUTE = 1;
/** Alto mínimo de una cita en la grilla: área táctil de 24 px (WCAG 2.5.8). */
export const CAL_MIN_BLOCK_PX = 24;

/** Minutos desde la medianoche de Lima de un instante ISO (0–1439). */
export function limaMinuteOfDay(iso: string): number {
  return (((Math.floor(Date.parse(iso) / 60_000) + SHOP_UTC_OFFSET_MINUTES) % 1440) + 1440) % 1440;
}

/** Horas que muestra la grilla (minutos de Lima): del primer inicio al último fin, a la hora en punto. Sin nada, 9:00–20:00. */
export function gridHours(spans: readonly { start: string; end: string }[]): { startMinute: number; endMinute: number } {
  if (spans.length === 0) return { startMinute: 540, endMinute: 1200 };
  const starts = spans.map((s) => limaMinuteOfDay(s.start));
  const ends = spans.map((s, i) => starts[i] + minutesBetween(s.start, s.end));
  return {
    startMinute: Math.floor(Math.min(...starts) / 60) * 60,
    endMinute: Math.min(1440, Math.ceil(Math.max(...ends) / 60) * 60),
  };
}

/** Posición vertical en la grilla de un tramo de un día: top y alto en px (alto mínimo CAL_MIN_BLOCK_PX). */
export function toGrid(start: string, end: string, grid: { startMinute: number }): { top: number; height: number } {
  return {
    top: (limaMinuteOfDay(start) - grid.startMinute) * CAL_PX_PER_MINUTE,
    height: Math.max(CAL_MIN_BLOCK_PX, minutesBetween(start, end) * CAL_PX_PER_MINUTE),
  };
}

export interface Placed<T> {
  item: T;
  top: number;
  height: number;
  lane: number;
  lanes: number;
}

/** Citas de UN día en la grilla: por su hora y en carriles lado a lado cuando se cruzan. Orden estable por inicio. */
export function placeDay<T extends CalendarInterval>(items: readonly T[], grid: { startMinute: number }): Placed<T>[] {
  const sorted = items.map((item) => ({ item, ...attendanceInterval(item) })).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const placed: Placed<T>[] = [];
  let group: Placed<T>[] = [];
  let laneEnds: number[] = [];
  let groupEnd = -Infinity;
  const close = () => {
    for (const p of group) p.lanes = laneEnds.length;
    group = [];
    laneEnds = [];
  };
  for (const { item, start, end } of sorted) {
    const [s, e] = [Date.parse(start), Date.parse(end)];
    if (s >= groupEnd) close();
    let lane = laneEnds.findIndex((end) => end <= s);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = e;
    groupEnd = group.length === 0 ? e : Math.max(groupEnd, e);
    const p = { item, ...toGrid(start, end, grid), lane, lanes: 1 };
    group.push(p);
    placed.push(p);
  }
  close();
  for (let index = 0; index < placed.length; index++) {
    const current = placed[index];
    if (!current.item.actualEnd) continue;
    const next = sorted.slice(index + 1).find((candidate) => Date.parse(candidate.start) >= Date.parse(sorted[index].end));
    if (next) current.height = Math.min(current.height, Math.max(1, toGrid(next.start, next.end, grid).top - current.top));
  }
  return placed;
}

/** Huecos libres: lo abierto menos lo ocupado, sin los de menos de `minMinutes` (no cabe un corte). */
export function freeGaps(open: readonly Interval[], busy: readonly Interval[], minMinutes = 30): Interval[] {
  const taken = busy.map((b) => [Date.parse(b.start), Date.parse(b.end)]).sort((a, b) => a[0] - b[0]);
  const gaps: Interval[] = [];
  for (const o of open) {
    let cursor = Date.parse(o.start);
    const end = Date.parse(o.end);
    const push = (to: number) => {
      if ((to - cursor) / 60_000 >= minMinutes) gaps.push({ start: new Date(cursor).toISOString(), end: new Date(to).toISOString() });
    };
    for (const [s, e] of taken) {
      if (e <= cursor) continue;
      if (s >= end) break;
      push(s);
      cursor = Math.max(cursor, e);
    }
    push(end);
  }
  return gaps;
}
