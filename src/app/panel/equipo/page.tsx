import type { Metadata } from "next";
import { Suspense } from "react";
import { isPinLocked } from "@/core/entities/staff-access";
import { stationLabel } from "@/core/entities/station";
import { getDb } from "@/infrastructure/db/client";
import { DrizzleStaffRepository } from "@/infrastructure/db/repositories/staff-repository";
import { getAssistantWhatsApp } from "@/infrastructure/container";
import { DrizzleCapacityRepository } from "@/infrastructure/db/repositories/capacity-repository";
import { DrizzleAbsenceRepository } from "@/infrastructure/db/repositories/absence-repository";
import { TeamAccess } from "@/presentation/components/panel/team-access";
import { stationLinks } from "@/presentation/lib/station-links";
import { requireOwner } from "../session";

export const metadata: Metadata = { title: "Equipo y Accesos" };

export default function EquipoPage() {
  return (
    <main className="mx-auto w-full max-w-6xl px-4 pt-4 pb-24 sm:px-6">
      <h1 className="font-heading text-4xl">Equipo y Accesos</h1>
      <Suspense fallback={<p className="mt-6 min-h-96 text-muted-foreground">Cargando equipo…</p>}><AccessProfiles /></Suspense>
    </main>
  );
}

async function AccessProfiles() {
  const owner = await requireOwner();
  const profiles = await new DrizzleStaffRepository(getDb()).listTeam();
  const date = new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", dateStyle: "medium", timeStyle: "short" });
  const now = new Date();
  const number = getAssistantWhatsApp();
  const capacity = new DrizzleCapacityRepository(getDb());
  const globalPaused = Boolean(await capacity.active(null, now));
  const absences = new DrizzleAbsenceRepository(getDb());
  return <TeamAccess ownerId={owner.staffId} profiles={await Promise.all(profiles.map(async (profile) => ({
    id: profile.staffId, name: profile.name, role: profile.role, area: profile.area, isActive: profile.isActive,
    areas: profile.areas.map((area) => area === "spa" ? "SPA" : "BARBERIA"),
    upcoming: profile.upcoming,
    allowStaffVoidActiveCut: profile.allowStaffVoidActiveCut, allowStaffDeleteWaiting: profile.allowStaffDeleteWaiting,
    capacityPaused: Boolean(await capacity.active(profile.staffId, now)), globalPaused,
    absenceId: await absences.absenceId(profile.staffId, now),
    station: profile.area === "SPA" ? "Salón Spa" : stationLabel(profile.slug, profile.area),
    links: stationLinks(number, profile),
    pinStatus: isPinLocked(profile, now) ? "Bloqueado" : profile.hasPin ? "Activo" : "Sin PIN",
    pinChanged: profile.pinUpdatedAt ? date.format(profile.pinUpdatedAt) : null,
  })))} />;
}
