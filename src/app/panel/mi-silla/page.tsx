import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { STAFF_AREA_LABEL } from "@/core/entities/staff-access";
import { getAssistantWhatsApp, getUseCases } from "@/infrastructure/container";
import { AutoRefresh } from "@/presentation/components/panel/auto-refresh";
import { EarlyClosure } from "@/presentation/components/panel/early-closure";
import { getDb } from "@/infrastructure/db/client";
import { DrizzleCapacityRepository } from "@/infrastructure/db/repositories/capacity-repository";
import { DrizzleQueueRepository } from "@/infrastructure/db/repositories/queue-repository";
import { projectStationCapacity } from "@/infrastructure/db/repositories/queue-projection";
import { StationCard } from "@/presentation/components/panel/station-card";
import { StationShare } from "@/presentation/components/panel/station-share";
import { stationLinks } from "@/presentation/lib/station-links";
import { requireSession } from "../session";
import { listOwnPayments, listUnpaidTurns } from "@/app/api/panel/caja/read-payments";
import { OwnPayments, UnpaidTurns } from "@/presentation/components/panel/staff-payments";
import { StaffGoalCard } from "@/presentation/components/panel/staff-goal-card";
import { readStaffGoalProgress } from "./read-goal-progress";

export const metadata: Metadata = { title: "Estación" };

export default function MiSillaPage() {
  return (
    <main className="mx-auto w-full max-w-3xl p-4 pb-24 sm:p-6 sm:pb-24">
      <Suspense fallback={<p className="text-muted-foreground">Cargando tu silla…</p>}><StaffDay /></Suspense>
    </main>
  );
}

async function StaffDay() {
  const account = await requireSession();
  if (account.role === "OWNER") redirect("/panel");
  const now = new Date();
  const { staffId, slug, name, area } = account;
  const profile = { staffId, slug, name, area, allowStaffVoidActiveCut: account.allowStaffVoidActiveCut, allowStaffDeleteWaiting: account.allowStaffDeleteWaiting };
  const useCases = getUseCases();
  await useCases.closeDueTurns(now, staffId);
  const [day, closure, waiting, capacity, projectedCapacity, unpaid, payments, progress] = await Promise.all([
    useCases.getStationDay.execute(account, profile, now),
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
        <p className="text-sm text-dark-muted">Estación · {STAFF_AREA_LABEL[area]}</p>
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
      <StationShare links={stationLinks(getAssistantWhatsApp(), profile)} name={name} />
      <AutoRefresh />
    </div>
  );
}
