import type { Metadata } from "next";
import { Suspense } from "react";
import { z } from "zod";
import { SERVICE_AREAS } from "@/core/entities/catalog";
import { intersectHours } from "@/application/use-cases/agenda/effective-hours";
import { bookingWindow, nextImmediateStart, shopDateOf, shopWeekday } from "@/core/scheduling/availability";
import { getUseCases } from "@/infrastructure/container";
import { PanelBooking, type PanelSlotsResult } from "@/presentation/components/panel/panel-booking";
import { PanelGroupBooking } from "@/presentation/components/panel/panel-group-booking";
import { PanelReservationFlow } from "@/presentation/components/panel/panel-reservation-flow";
import { daysBetween } from "@/presentation/lib/days";
import { requirePanelSession } from "../session";
import { createPanelAppointmentAction, createPanelGroupAction, getPanelSlotsAction, getPanelGroupSlotsAction } from "./actions";

export const metadata: Metadata = { title: "Reservar" };

export default function PanelReservarPage({ searchParams }: PageProps<"/panel/reservar">) {
  return (
    <main className="mx-auto w-full max-w-6xl px-4 pt-4 pb-24 sm:px-6">
      <Suspense fallback={<p className="mt-6 min-h-96 text-muted-foreground">Cargando…</p>}>
        <Reservar searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Reservar({ searchParams }: Pick<PageProps<"/panel/reservar">, "searchParams">) {
  await requirePanelSession();
  const params = await searchParams;
  const { getCatalog, bookFromPanel, manageSchedule } = getUseCases();
  const now = new Date();
  const today = shopDateOf(now);
  const last = shopDateOf(bookingWindow(now, 0).notAfter);

  const { services, barbers, weeklyHours } = await getCatalog.execute();
  const professionalWeeks = await Promise.all(barbers.map(async (b) => {
    const own = await manageSchedule.getOwnWeeklyHours(b.id);
    return own ? weeklyHours.map((hours, day) => intersectHours(hours, own[day] ?? [])) : weeklyHours;
  }));
  const closed = (date: string) => professionalWeeks.every((week) => !week[shopWeekday(date)]?.length);
  const days = daysBetween(today, last).map((date) => ({ date, closed: closed(date) }));

  const requestedDay = z.iso.date().safeParse([params.dia].flat()[0]).data;
  const openDay = days.find((d) => !d.closed)?.date ?? today;
  let initialDate = requestedDay && days.some((d) => d.date === requestedDay && !d.closed) ? requestedDay : openDay;

  const firstArea = SERVICE_AREAS.find((a) => services.some((s) => (s.area ?? "barberia") === a)) ?? "barberia";
  const firstService = services.find((s) => (s.area ?? "barberia") === firstArea);

  let initialSlots: PanelSlotsResult = { slots: [], closed: closed(initialDate) };
  if (firstService) {
    let res = await bookFromPanel.availableSlots({
      barberId: null,
      serviceIds: [firstService.id],
      date: initialDate,
    });
    if (res.slots.length === 0 && res.alternatives?.nextFree) {
      initialDate = res.alternatives.nextFree.date;
      res = { slots: res.alternatives.nextFree.slots, closed: closed(initialDate) };
    }
    const slots = res.slots.map((s) => s.start.toISOString());
    const immediateCandidate = initialDate === today ? nextImmediateStart(now).toISOString() : undefined;
    initialSlots = {
      slots,
      immediateIso: immediateCandidate && slots.includes(immediateCandidate) ? immediateCandidate : undefined,
      closed: res.closed,
      alternatives: res.alternatives && {
        otherBarbers: res.alternatives.otherBarbers.map((b) => ({
          barberId: b.barberId,
          name: b.name,
          count: b.slots.length,
        })),
        nextDate: res.alternatives.nextFree?.date,
      },
    };
  }

  return (
    <PanelReservationFlow date={initialDate} group={<PanelGroupBooking services={services} barbers={barbers} today={today} last={last} loadSlots={getPanelGroupSlotsAction} createAction={createPanelGroupAction} />} individual={<PanelBooking embedded
      services={services}
      barbers={barbers}
      days={days}
      initialDate={initialDate}
      initialSlots={initialSlots}
      loadSlots={getPanelSlotsAction}
      createAction={createPanelAppointmentAction}
    />} />
  );
}
