// Todo se muestra en la hora de la barbería, venga de donde venga el visitante.
import { shopTime } from "@/application/shop-time";
const TIME_ZONE = "America/Lima";

const price = new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" });
const longDate = new Intl.DateTimeFormat("es-PE", { timeZone: TIME_ZONE, weekday: "long", day: "numeric", month: "long" });
const dayParts = new Intl.DateTimeFormat("es-PE", { timeZone: TIME_ZONE, weekday: "short", day: "numeric", month: "short" });

export const WEEKDAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

export const formatPrice = (cents: number) => price.format(cents / 100);
export const formatTime = shopTime;
const clock12 = new Intl.DateTimeFormat("es-PE", { timeZone: TIME_ZONE, hour: "numeric", minute: "2-digit", hour12: true });
export const formatTime12 = (iso: string | Date) => clock12.format(new Date(iso));
export const formatLongDate = (iso: string | Date) => longDate.format(new Date(iso));

/** 600 → "10:00" (minutos desde medianoche local). */
export const formatMinuteOfDay = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

/** "2026-11-09" a { weekday: "lun", day: "9", month: "nov" }, para la tira de días. */
export function formatDayParts(date: string) {
  const parts = dayParts.formatToParts(new Date(date + "T12:00:00-05:00"));
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value.replace(".", "") ?? "";
  return { weekday: value("weekday"), day: value("day"), month: value("month") };
}
