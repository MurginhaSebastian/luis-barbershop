"use client";

import { useState, type ReactNode } from "react";
import { PanelBookingHeader } from "./panel-booking";

export function PanelReservationFlow({ date, individual, group }: { date: string; individual: ReactNode; group: ReactNode }) {
  const [mode, setMode] = useState<"individual" | "group">("individual");
  return <>
    <PanelBookingHeader date={date} />
    <p className="mt-3 text-sm text-light-muted">Registra citas manuales verificando las horas libres reales. Nacen confirmadas al instante.</p>
    <div role="group" aria-label="Tipo de cita" className="mt-4 inline-flex gap-1 rounded-sm border border-light-outline bg-light-card p-1">
      {([['individual', 'Individual'], ['group', 'Grupo (2–5)']] as const).map(([value, label]) => <button type="button" key={value} aria-pressed={mode === value} onClick={() => setMode(value)} className={`min-h-11 rounded-sm px-4 font-semibold text-sm focus-visible:outline-2 focus-visible:outline-gold-on-light ${mode === value ? "bg-dark-canvas text-on-dark-canvas" : "text-light-muted hover:bg-light-canvas"}`}>{label}</button>)}
    </div>
    {mode === "individual" ? individual : group}
  </>;
}
