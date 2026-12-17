import type { Metadata } from "next";
import { Suspense } from "react";
import { STAFF_AREA_LABEL } from "@/core/entities/staff-access";
import { shopTime } from "@/application/shop-time";
import { getUseCases } from "@/infrastructure/container";
import { STATUS } from "@/presentation/components/panel/appointment-status";
import { cn } from "@/presentation/lib/utils";
import { requireSession } from "../session";

export const metadata: Metadata = { title: "Mi silla" };

export default function MiSillaPage() {
  return (
    <main className="mx-auto w-full max-w-4xl px-4 pt-4 pb-24 sm:px-6">
      <h1 className="font-heading text-4xl">Mi silla</h1>
      <Suspense fallback={<p className="mt-6 min-h-96 text-muted-foreground">Cargando agenda…</p>}><StaffDay /></Suspense>
    </main>
  );
}

async function StaffDay() {
  const account = await requireSession();
  const now = new Date();
  const day = new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", dateStyle: "full" }).format(now);
  const appointments = await getUseCases().getStaffDay.execute(account.staffId, now);
  return (
    <section className="mt-5 space-y-4" aria-label="Citas del día">
      <div className="rounded-xl border border-border bg-card p-4">
        <h2 className="font-headline text-title-md">{account.name} · {STAFF_AREA_LABEL[account.area]}</h2>
        <p className="text-sm text-muted-foreground">{day}</p>
      </div>
      {appointments.length === 0 ? <p className="text-muted-foreground">No tienes citas hoy.</p> : (
        <ul className="space-y-3">
          {appointments.map((appointment) => (
            <li key={appointment.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-4">
              <div>
                <p className="font-label text-sm">{shopTime(appointment.start)}–{shopTime(appointment.end)}</p>
                <h3 className="font-headline text-title-md">{appointment.customerName}</h3>
                <p className="text-sm text-muted-foreground">{appointment.services.join(" · ")}</p>
              </div>
              <span className={cn("rounded-full border px-3 py-1 text-sm", STATUS[appointment.status].badge)}>{STATUS[appointment.status].label}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
