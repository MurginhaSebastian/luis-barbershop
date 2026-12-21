"use client";

import { useState, useTransition } from "react";
import type { BusinessHours } from "@/core/scheduling/availability";
import { HoursEditor, Switch } from "./hours-editor";
import type { AdminState } from "./admin-state";
import { FormStatus } from "./form-status";

type Professional = { id: string; name: string; week: BusinessHours[][] | null };

export function OwnHoursEditor({ professionals, action }: {
  professionals: Professional[];
  action: (barberId: string, mode: "activate" | "inherit" | "save", form: FormData) => Promise<AdminState>;
}) {
  const [selected, setSelected] = useState(professionals[0]?.id ?? "");
  const [state, setState] = useState<AdminState>({});
  const [pending, startTransition] = useTransition();
  const professional = professionals.find((p) => p.id === selected);

  return (
    <section className="space-y-3 rounded-md border border-light-outline bg-light-card p-4 text-on-light-card sm:p-6">
      <h2 className="text-lg font-semibold">Horario propio por profesional (opcional)</h2>
      <div className="flex flex-wrap items-end gap-4">
        <label className="flex flex-col gap-1 text-sm">
          Profesional
          <select className="h-10 rounded-sm border border-light-outline bg-light-canvas px-3" value={selected}
            disabled={pending} onChange={(e) => { setSelected(e.target.value); setState({}); }}>
            {professionals.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        {professional && (
          <fieldset disabled={pending}>
            <Switch checked={professional.week !== null} label="Horario propio"
              on="Horario propio activo" off="Hereda horario general"
              onChange={(enabled) => startTransition(async () => {
                setState(await action(professional.id, enabled ? "activate" : "inherit", new FormData()));
              })} />
          </fieldset>
        )}
      </div>
      <FormStatus state={state} />
      {professional?.week && (
        <HoursEditor key={professional.id} own weeklyHours={professional.week}
          action={async () => ({})} saveWeek={(form) => action(professional.id, "save", form)} />
      )}
    </section>
  );
}
