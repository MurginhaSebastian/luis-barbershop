import type { Metadata } from "next";
import { Suspense } from "react";
import { z } from "zod";
import { redirect } from "next/navigation";
import { STAFF_AREA_LABEL } from "@/core/entities/staff-access";
import { getUseCases } from "@/infrastructure/container";
import { AgendaTabs } from "@/presentation/components/panel/agenda-tabs";
import { AutoRefresh } from "@/presentation/components/panel/auto-refresh";
import { getDb } from "@/infrastructure/db/client";
import { DrizzleCapacityRepository } from "@/infrastructure/db/repositories/capacity-repository";
import { DrizzleQueueRepository } from "@/infrastructure/db/repositories/queue-repository";
import { projectStationCapacity } from "@/infrastructure/db/repositories/queue-projection";
import { QueueControls } from "@/presentation/components/panel/queue-controls";
import { StationTimeline } from "@/presentation/components/panel/station-timeline";
import { AgendaCalendar } from "@/presentation/components/panel/agenda-calendar";
import { shopDateOf } from "@/core/scheduling/availability";
import { requireSession } from "../session";

export const metadata: Metadata = { title: "Calendario" };

export default function MiCalendarioPage({ searchParams }: PageProps<"/panel/mi-calendario">) {
  return (
    <main className="mx-auto w-full max-w-5xl min-w-0 p-3 pb-24 sm:p-6 sm:pb-24">
      <AgendaTabs current="calendario" staff />
      <Suspense fallback={<p className="text-muted-foreground">Cargando tu calendario…</p>}><StaffCalendar searchParams={searchParams} /></Suspense>
    </main>
  );
}

async function StaffCalendar({ searchParams }: Pick<PageProps<"/panel/mi-calendario">, "searchParams">) {
  const account = await requireSession();
  if (account.role === "OWNER") redirect("/panel");
  const now = new Date();
  const { staffId, slug, name, area } = account;
  const profile = { staffId, slug, name, area, allowStaffVoidActiveCut: account.allowStaffVoidActiveCut, allowStaffDeleteWaiting: account.allowStaffDeleteWaiting };
  const params = await searchParams;
  const today = shopDateOf(now);
  const date = z.iso.date().catch(today).parse(params.dia);
  const view = z.enum(["dia", "semana"]).catch("dia").parse(params.vista);
  const useCases = getUseCases();
  await useCases.closeDueTurns(now, staffId);
  const [day, calendar, waiting, capacity, projectedCapacity] = await Promise.all([
    useCases.getStationDay.execute(account, profile, now),
    useCases.getAgenda.executePersonal(account, date, view),
    new DrizzleQueueRepository(getDb()).list(),
    new DrizzleCapacityRepository(getDb()).active(staffId, now),
    projectStationCapacity(getDb(), now),
  ]);
  if (!day) return null;
  const ownCapacity = new Map([...projectedCapacity].filter(([id]) => id === staffId));
  return (
    <div className="min-w-0 space-y-3 rounded-2xl bg-dark-canvas p-3 text-on-dark-canvas sm:p-6">
      <header>
        <p className="text-sm text-dark-muted">Calendario · {STAFF_AREA_LABEL[area]}</p>
        <h1 className="font-heading text-3xl">{name}</h1>
        <p className="mt-1 text-sm text-dark-muted">
          {day.completedCount} {day.completedCount === 1 ? "atención hoy" : "atenciones hoy"}
        </p>
      </header>
      <div className="min-w-0 rounded-xl border border-dark-outline bg-dark-elevated p-3">
      <QueueControls area={area} staffId={staffId} entries={waiting.filter((entry) => entry.staffId === staffId)}
        services={day.services} capacity={ownCapacity}
        enabled={day.isWithinBusinessHours && !capacity} allowDelete={account.allowStaffDeleteWaiting ?? true} />
      </div>
      <section aria-label="Mi calendario" className="min-w-0 max-w-full rounded-lg bg-light-canvas p-2 text-on-light-card sm:p-3">
        <AgendaCalendar agenda={calendar} date={date} today={today} />
      </section>
      <details className="group min-w-0 rounded-xl border border-dark-outline bg-dark-elevated p-3">
        <summary className="flex min-h-11 cursor-pointer items-center justify-between rounded-lg font-semibold focus-visible:outline-2 focus-visible:outline-gold">
          Ver lista de hoy ({day.timeline.length}) <span aria-hidden className="text-gold group-open:rotate-180">⌄</span>
        </summary>
        <div className="mt-2 space-y-2">
          <h2 className="font-headline text-lg">Mis turnos de hoy</h2>
          <StationTimeline appointments={day.timeline} canVoid={account.allowStaffVoidActiveCut ?? false} />
        </div>
      </details>
      <AutoRefresh />
    </div>
  );
}
