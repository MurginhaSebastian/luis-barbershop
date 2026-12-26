"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/presentation/lib/utils";

const canonicalTime = /^([01]\d|2[0-3]):([0-5]\d)$/;
const enteredTime = /^(\d{1,2}):([0-5]\d)$/;
type Period = "am" | "pm";

function displayTime(value: string, fallback: Period) {
  const match = canonicalTime.exec(value);
  if (!match) return { clock: value, period: fallback };
  const hour = Number(match[1]);
  return { clock: `${String(hour % 12 || 12).padStart(2, "0")}:${match[2]}`, period: hour >= 12 ? "pm" as const : "am" as const };
}

function toTime(clock: string, period: Period): string {
  const match = enteredTime.exec(clock);
  if (!match) return clock;
  const hour = Number(match[1]);
  if (hour > 23) return clock;
  // A 24-hour value typed or pasted is accepted and converted for display.
  const normalized = hour > 12 || hour === 0 ? hour : hour % 12 + (period === "pm" ? 12 : 0);
  return `${String(normalized).padStart(2, "0")}:${match[2]}`;
}

/** Visible 12-hour input; the form always transmits the existing HH:mm contract. */
export function MeridiemTimeInput({ id, label, name, value, onChange, disabled, required, className }: {
  id?: string;
  label: string;
  name?: string;
  value?: string;
  onChange?: (time: string) => void;
  disabled?: boolean;
  required?: boolean;
  className: string;
}) {
  const [localValue, setLocalValue] = useState("");
  const [fallback, setFallback] = useState<Period>("am");
  const input = useRef<HTMLInputElement>(null);
  const time = value ?? localValue;
  const { clock, period } = displayTime(time, fallback);
  const update = (next: string) => { if (onChange) onChange(next); else setLocalValue(next); };
  useEffect(() => {
    if (input.current && document.activeElement !== input.current) input.current.value = clock;
  }, [clock]);
  return <div className="flex min-w-0 items-center gap-1">
    <input ref={input} id={id} aria-label={label} type="text" placeholder="hh:mm" defaultValue={clock} disabled={disabled} required={required}
      pattern="(?:0?[1-9]|1[0-2]):[0-5][0-9]" className={cn(className, "min-w-0 flex-1 px-1")}
      onChange={(event) => { setFallback(period); update(toTime(event.target.value, period)); }}
      onBlur={(event) => {
        const next = toTime(event.target.value, period);
        event.target.value = displayTime(next, period).clock;
      }} />
    <select aria-label={`Período de ${label}`} value={period} disabled={disabled} className={cn(className, "w-auto shrink-0 px-1 text-xs")}
      onChange={(event) => { const next = event.target.value as Period; setFallback(next); const entered = input.current?.value ?? clock; if (entered) update(toTime(entered, next)); }}>
      <option value="am">a. m.</option>
      <option value="pm">p. m.</option>
    </select>
    {name && <input type="hidden" name={name} value={time} disabled={disabled} />}
  </div>;
}
