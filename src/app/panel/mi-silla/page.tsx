import type { Metadata } from "next";
import { Suspense } from "react";
import { STAFF_AREA_LABEL } from "@/core/entities/staff-access";
import { getAssistantWhatsApp, getUseCases } from "@/infrastructure/container";
import { AutoRefresh } from "@/presentation/components/panel/auto-refresh";
import { StationCard } from "@/presentation/components/panel/station-card";
import { StationShare } from "@/presentation/components/panel/station-share";
import { StationTimeline } from "@/presentation/components/panel/station-timeline";
import { stationLinks } from "@/presentation/lib/station-links";
import { SITE_URL } from "@/app/site-url";
import { requireSession } from "../session";

export const metadata: Metadata = { title: "Mi silla" };

export default function MiSillaPage() {
  return (
    <main className="mx-auto w-full max-w-3xl p-4 pb-24 sm:p-6 sm:pb-24">
      <Suspense fallback={<p className="text-muted-foreground">Cargando tu silla…</p>}><StaffDay /></Suspense>
    </main>
  );
}

async function StaffDay() {
  const account = await requireSession();
  const now = new Date();
  const { staffId, slug, name, area } = account;
  const profile = { staffId, slug, name, area };
  const day = await getUseCases().getStationDay.execute(account, profile, now);
  if (!day) return null;
  return (
    <div className="space-y-5 rounded-2xl bg-dark-canvas p-4 text-on-dark-canvas sm:p-6">
      <header>
        <p className="text-sm text-dark-muted">Mi silla · {STAFF_AREA_LABEL[area]}</p>
        <h1 className="font-heading text-4xl">{name}</h1>
        <p className="mt-1 text-sm text-dark-muted">
          {day.completedCount} {day.completedCount === 1 ? "atención hoy" : "atenciones hoy"}
        </p>
      </header>
      <StationCard day={day} asOf={now.getTime()} staff />
      <section className="space-y-2" aria-label="Turnos de hoy">
        <h2 className="font-headline text-lg">Mis turnos de hoy</h2>
        <StationTimeline appointments={day.timeline} />
      </section>
      <StationShare links={stationLinks(SITE_URL, getAssistantWhatsApp(), profile)} name={name} />
      <AutoRefresh />
    </div>
  );
}
