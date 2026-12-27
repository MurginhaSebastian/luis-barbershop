import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { z } from "zod";
import { shopDateOf } from "@/core/scheduling/availability";
import { getAssistantWhatsApp, getUseCases, getVapidPublicKey } from "@/infrastructure/container";
import { STATION_LABELS } from "@/core/entities/station";
import { AgendaView } from "@/presentation/components/panel/agenda-view";
import { AutoRefresh } from "@/presentation/components/panel/auto-refresh";
import { EarlyClosure } from "@/presentation/components/panel/early-closure";
import { PushToggle } from "@/presentation/components/panel/push-toggle";
import { STATUS } from "@/presentation/components/panel/appointment-status";
import { getDb } from "@/infrastructure/db/client";
import { DrizzleCapacityRepository } from "@/infrastructure/db/repositories/capacity-repository";
import { CapacityControls } from "@/presentation/components/panel/capacity-controls";
import { DrizzleQueueRepository } from "@/infrastructure/db/repositories/queue-repository";
import { DrizzleOwnerAlertRepository } from "@/infrastructure/db/repositories/owner-alert-repository";
import { OwnerAlerts } from "@/presentation/components/panel/owner-alerts";
import { projectStationCapacity } from "@/infrastructure/db/repositories/queue-projection";
import { QueueControls } from "@/presentation/components/panel/queue-controls";
import { StationCard } from "@/presentation/components/panel/station-card";
import { StationShare } from "@/presentation/components/panel/station-share";
import { StationTimeline } from "@/presentation/components/panel/station-timeline";
import { stationLinks } from "@/presentation/lib/station-links";
import type { StaffSession } from "@/core/entities/staff-access";
import { changeStatusAction, changeAgendaAppointmentAction } from "./actions";
import { sendTestPushAction, subscribePushAction, unsubscribePushAction } from "./push-actions";
import { requireOwner } from "./session";

export const metadata: Metadata = { title: "Agenda" };

export default function PanelPage({ searchParams }: PageProps<"/panel">) {
  return (
    <main className="mx-auto w-full max-w-7xl p-4 pb-24 sm:p-6 sm:pb-24">
      {/* La barra de la agenda ya titula con la fecha: el h1 queda para lectores de pantalla. */}
      <h1 className="sr-only">Agenda</h1>
      <Suspense fallback={<p className="min-h-96 text-muted-foreground">Cargando…</p>}>
        <Panel searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Panel({ searchParams }: Pick<PageProps<"/panel">, "searchParams">) {
  const owner = await requireOwner();
  const now = new Date();
  const today = shopDateOf(now);
  const [params, closure] = await Promise.all([searchParams, getUseCases().earlyClosure.status(now)]);
  if (params.dia === undefined && params.vista === undefined) {
    return <><EarlyClosure status={closure} owner /><OwnerTabs current="estaciones" /><OwnerStations owner={owner} now={now} params={params} /></>;
  }
  const date = z.iso.date().catch(today).parse(params.dia);
  const view = z.enum(["dia", "semana", "mes"]).catch("dia").parse(params.vista);
  const [agenda, stations] = await Promise.all([getUseCases().getAgenda.execute({ date, view }), getUseCases().listActiveStations()]);
  return (
    <>
      <EarlyClosure status={closure} owner />
      <OwnerTabs current="calendario" />
      <AgendaView
        agenda={agenda}
        date={date}
        today={today}
        changeStatus={changeStatusAction}
        changeAgenda={changeAgendaAppointmentAction}
        stations={stations.map(({ staffId, name, area }) => ({ staffId, name, area }))}
        extra={
          <PushToggle
            // Elemento de servidor que pasa por componentes cliente: al navegar sin recargar, React lo exige con key.
            key="push"
            publicKey={getVapidPublicKey()}
            subscribe={subscribePushAction}
            unsubscribe={unsubscribePushAction}
            sendTest={sendTestPushAction}
          />
        }
      />
      <AutoRefresh />
    </>
  );
}

function OwnerTabs({ current }: { current: "estaciones" | "calendario" }) {
  return (
    <nav aria-label="Agenda y estaciones" className="mb-4 grid grid-cols-2 gap-1 rounded-lg border border-dark-outline bg-dark-canvas p-1 text-on-dark-canvas sm:mb-6">
      {[{ id: "calendario", label: "Calendario", href: "/panel?vista=dia" }, { id: "estaciones", label: "Estaciones de hoy", href: "/panel" }].map((tab) => (
        <Link key={tab.id} href={tab.href} aria-current={current === tab.id ? "page" : undefined}
          className={`flex min-h-12 items-center justify-center rounded-md px-3 text-center font-semibold focus-visible:outline-2 focus-visible:outline-gold ${current === tab.id ? "bg-gold text-on-gold" : "hover:bg-dark-elevated"}`}>
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

async function OwnerStations({ owner, now, params }: {
  owner: StaffSession; now: Date; params: Awaited<PageProps<"/panel">["searchParams"]>;
}) {
  const { listActiveStations, getStationDay, closeDueTurns } = getUseCases();
  await closeDueTurns(now);
  const queue = new DrizzleQueueRepository(getDb());
  const capacity = new DrizzleCapacityRepository(getDb());
  const [profiles, waiting, globalCapacity, alerts, projectedCapacity] = await Promise.all([listActiveStations(), queue.list(), capacity.upcoming(null, now), new DrizzleOwnerAlertRepository(getDb()).list(owner), projectStationCapacity(getDb(), now)]);
  const restrictions = new Map(await Promise.all(profiles.map(async (profile) => [profile.staffId, await capacity.upcoming(profile.staffId, now)] as const)));
  const days = (await Promise.all(profiles.map((profile) => getStationDay.execute(owner, profile, now))))
    .filter((day) => day !== null);
  const columns = Object.entries(STATION_LABELS);
  const labels = new Map(profiles.map(({ staffId, name }) => [staffId, name]));
  const number = getAssistantWhatsApp();
  const staff = typeof params.profesional === "string" && labels.has(params.profesional) ? params.profesional : "";
  const status = typeof params.estado === "string" && Object.hasOwn(STATUS, params.estado) ? params.estado : "";
  const timeline = days.flatMap((day) => day.timeline)
    .filter((appointment) => (!staff || appointment.staffId === staff) && (!status || appointment.status === status))
    .sort((a, b) => a.start.getTime() - b.start.getTime());

  return (
    <div className="space-y-6 rounded-2xl bg-dark-canvas p-4 text-on-dark-canvas sm:p-6">
      <h2 className="font-heading text-4xl">Estaciones de hoy</h2>
      <div className="flex flex-wrap items-center gap-3"><span className="text-sm">{globalCapacity.some((r) => r.startsAt <= now) ? "Cupo lleno en el local" : "Nuevos cortes del local"}</span><CapacityControls staffId={null} paused={globalCapacity.length > 0} /></div>
      <OwnerAlerts alerts={alerts} />
      <section aria-label="Estaciones" className="grid gap-4 md:grid-cols-2">
        {columns.map(([slug, label]) => {
          const day = days.find(({ profile }) => profile.slug === slug);
          const windows = day ? restrictions.get(day.profile.staffId) ?? [] : [];
          const activeCapacity = windows.find((window) => window.startsAt <= now);
          const ownCapacity = windows.find((window) => window.staffId === day?.profile.staffId);
          return day ? (
            <div key={slug} className="space-y-2">
              <StationCard day={day} asOf={now.getTime()} capacity={projectedCapacity} capacityStopped={Boolean(activeCapacity)} capacityStaffId={ownCapacity ? ownCapacity.staffId : null} capacityScheduled={Boolean(ownCapacity)} waiting={[...waiting.filter((entry) => entry.staffId === day.profile.staffId), ...waiting.filter((entry) => !entry.staffId && entry.area === day.profile.area)]} />
              <QueueControls area={day.profile.area} staffId={day.profile.staffId}
                entries={waiting.filter((entry) => entry.staffId === day.profile.staffId)}
                services={day.services} profiles={profiles} capacity={projectedCapacity} enabled={day.isWithinBusinessHours && !activeCapacity} owner />
              <details className="rounded-lg border border-dark-outline p-2">
                <summary className="cursor-pointer p-1 text-sm text-gold">Enlace y QR · {day.profile.name}</summary>
                <StationShare links={stationLinks(number, day.profile)} name={day.profile.name} />
              </details>
            </div>
          ) : (
            <article key={slug} className="rounded-xl border border-dark-outline bg-dark-elevated p-5">
              <h3 className="font-headline text-lg">{label}</h3>
              <p className="mt-2 text-sm text-dark-muted">Fuera de servicio</p>
            </article>
          );
        })}
      </section>
      <section className="grid gap-4 md:grid-cols-2" aria-label="Cola general">
        {(["BARBERIA", "SPA"] as const).map((area) => (
          <div key={area} className="rounded-xl border border-dark-outline p-4">
            <h3 className="font-headline text-lg">Cola general · {area === "BARBERIA" ? "Barbería" : "Spa"}</h3>
            <QueueControls area={area} staffId={null} entries={waiting.filter((entry) => !entry.staffId && entry.area === area)}
              services={days.find((day) => day.profile.area === area)?.services ?? []} profiles={profiles} capacity={projectedCapacity}
              enabled={days.some((day) => day.profile.area === area && day.isWithinBusinessHours && !(restrictions.get(day.profile.staffId) ?? []).some((r) => r.startsAt <= now))} owner />
          </div>
        ))}
      </section>
      <div className="flex flex-wrap items-center gap-4">
        <Link href="/panel/reservar" className="inline-flex min-h-11 items-center rounded-lg bg-gold px-4 font-semibold text-black">
          + Agendar cita manual
        </Link>
      </div>
      <section className="space-y-3" aria-labelledby="turnos-hoy">
        <h2 id="turnos-hoy" className="font-headline text-xl">Turnos de hoy</h2>
        <form action="/panel" method="get" className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-sm">
            Profesional
            <select name="profesional" defaultValue={staff} className="min-h-11 rounded-lg border border-dark-outline bg-dark-elevated px-2">
              <option value="">Todos</option>
              {profiles.map(({ staffId, name }) => <option key={staffId} value={staffId}>{name}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            Estado
            <select name="estado" defaultValue={status} className="min-h-11 rounded-lg border border-dark-outline bg-dark-elevated px-2">
              <option value="">Todos</option>
              {Object.entries(STATUS).map(([value, item]) => <option key={value} value={value}>{item.short}</option>)}
            </select>
          </label>
          <button type="submit" className="min-h-11 rounded-lg border border-gold/40 px-3 text-sm text-gold">Filtrar</button>
        </form>
        <StationTimeline appointments={timeline} staffNames={labels} />
      </section>
      <AutoRefresh />
    </div>
  );
}
