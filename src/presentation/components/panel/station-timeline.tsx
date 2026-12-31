import { shopTime } from "@/application/shop-time";
import type { StationAppointment } from "@/application/ports/repositories/station-repository";
import { cn } from "@/presentation/lib/utils";
import { CutCorrection } from "./cut-correction";
import { STATUS } from "./appointment-status";

export function StationTimeline({ appointments, staffNames, canVoid = Boolean(staffNames) }: {
  appointments: readonly StationAppointment[];
  staffNames?: ReadonlyMap<string, string>;
  canVoid?: boolean;
}) {
  if (appointments.length === 0) return <p className="text-sm text-dark-muted">No hay turnos para mostrar.</p>;
  return (
    <ul className="divide-y divide-dark-outline rounded-xl border border-dark-outline bg-dark-elevated px-4 text-on-dark-elevated">
      {appointments.map((appointment) => {
        const status = STATUS[appointment.status];
        return (
          <li key={appointment.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0 break-words">
              <p className="text-sm text-dark-muted">
                {shopTime(appointment.start)}{staffNames && ` · ${staffNames.get(appointment.staffId) ?? ""}`}
              </p>
              <p className="font-semibold">{appointment.customerName}</p>
              <p className="text-sm text-dark-muted">{appointment.services.join(" · ")}</p>
              {appointment.notes && <p className="break-words text-sm text-dark-muted">Observaciones: {appointment.notes}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn("rounded-full border px-2 py-0.5 text-xs", status.badge)}>{status.short}</span>
              {appointment.status === "COMPLETED" && <CutCorrection appointment={appointment} canVoid={canVoid} />}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
