import type { Metadata } from "next";
import { Suspense } from "react";
import { z } from "zod";
import { redirect } from "next/navigation";
import { STAFF_AREA_LABEL } from "@/core/entities/staff-access";
import { getAssistantWhatsApp, getUseCases } from "@/infrastructure/container";
import { AutoRefresh } from "@/presentation/components/panel/auto-refresh";
import { EarlyClosure } from "@/presentation/components/panel/early-closure";
import { getDb } from "@/infrastructure/db/client";
import { DrizzleCapacityRepository } from "@/infrastructure/db/repositories/capacity-repository";
import { DrizzleQueueRepository } from "@/infrastructure/db/repositories/queue-repository";
import { projectStationCapacity } from "@/infrastructure/db/repositories/queue-projection";
import { QueueControls } from "@/presentation/components/panel/queue-controls";
import { StationCard } from "@/presentation/components/panel/station-card";
import { StationShare } from "@/presentation/components/panel/station-share";
import { StationTimeline } from "@/presentation/components/panel/station-timeline";
import { AgendaCalendar } from "@/presentation/components/panel/agenda-calendar";
import { stationLinks } from "@/presentation/lib/station-links";
import { shopDateOf } from "@/core/scheduling/availability";
import { requireSession } from "../session";
import { listOwnPayments, listUnpaidTurns } from "@/app/api/panel/caja/read-payments";
import { OwnPayments, UnpaidTurns } from "@/presentation/components/panel/staff-payments";
import { StaffGoalCard } from "@/presentation/components/panel/staff-goal-card";
import { readStaffGoalProgress } from "./read-goal-progress";

export const metadata: Metadata = { title: "Mi silla" };

export default function MiSillaPage({ searchParams }: PageProps<"/panel/mi-silla">) {
  return (
    <main className="mx-auto w-full max-w-3xl p-4 pb-24 sm:p-6 sm:pb-24">
      <Suspense fallback={<p className="text-muted-foreground">Cargando tu silla…</p>}><StaffDay searchParams={searchParams} /></Suspense>
    </main>
  );
}

async function StaffDay({ searchParams }: Pick<PageProps<"/panel/mi-silla">, "searchParams">) {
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
  const [day, calendar, closure, waiting, capacity, projectedCapacity, unpaid, payments, progress] = await Promise.all([
    useCases.getStationDay.execute(account, profile, now),
    useCases.getAgenda.executePersonal(account, date, view),
    useCases.earlyClosure.status(now),
    new DrizzleQueueRepository(getDb()).list(),
    new DrizzleCapacityRepository(getDb()).active(staffId, now),
    projectStationCapacity(getDb(), now),
    listUnpaidTurns(getDb(), account),
    listOwnPayments(getDb(), account),
    readStaffGoalProgress(getDb(), account, now),
  ]);
  if (!day) return null;
  const ownCapacity = new Map([...projectedCapacity].filter(([id]) => id === staffId));
  return (
    <div className="space-y-5 rounded-2xl bg-dark-canvas p-4 text-on-dark-canvas sm:p-6">
      <header>
        <p className="text-sm text-dark-muted">Mi silla · {STAFF_AREA_LABEL[area]}</p>
        <h1 className="font-heading text-4xl">{name}</h1>
        <p className="mt-1 text-sm text-dark-muted">
          {day.completedCount} {day.completedCount === 1 ? "atención hoy" : "atenciones hoy"}
        </p>
      </header>
      <EarlyClosure status={closure} />
      <StationCard day={day} asOf={now.getTime()} staff capacity={ownCapacity} capacityStopped={Boolean(capacity)} capacityStaffId={capacity?.staffId} waiting={[...waiting.filter((entry) => entry.staffId === staffId), ...waiting.filter((entry) => !entry.staffId && entry.area === area)]} />
      <StaffGoalCard progress={progress} />
      <UnpaidTurns turns={unpaid} />
      <OwnPayments payments={payments} />
      <QueueControls area={area} staffId={staffId} entries={waiting.filter((entry) => entry.staffId === staffId)}
        services={day.services} capacity={ownCapacity}
        enabled={day.isWithinBusinessHours && !capacity} allowDelete={account.allowStaffDeleteWaiting ?? true} />
      <section aria-label="Mi calendario" className="min-w-0 rounded-lg bg-light-canvas p-2 text-on-light-card sm:p-3">
        <AgendaCalendar agenda={calendar} date={date} today={today} />
      </section>
      <section className="space-y-2" aria-label="Turnos de hoy">
        <h2 className="font-headline text-lg">Mis turnos de hoy</h2>
        <StationTimeline appointments={day.timeline} canVoid={account.allowStaffVoidActiveCut ?? false} />
      </section>
      <StationShare links={stationLinks(getAssistantWhatsApp(), profile)} name={name} />
      <AutoRefresh />
    </div>
  );
}
