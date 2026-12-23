"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { pinLength, STAFF_AREA_LABEL, STAFF_AREAS, type StaffArea, type StaffRole } from "@/core/entities/staff-access";
import { primaryButtonClass } from "@/presentation/components/booking/styles";
import { AbsenceControls } from "./absence-controls";
import { StationShare } from "./station-share";
import type { stationLinks } from "@/presentation/lib/station-links";
import { cn } from "@/presentation/lib/utils";

type Profile = {
  id: string; name: string; role: StaffRole; area: StaffArea; isActive: boolean;
  pinStatus: "Activo" | "Sin PIN" | "Bloqueado"; pinChanged: string | null;
  areas: StaffArea[]; upcoming: number; absenceId: string | null;
  allowStaffVoidActiveCut?: boolean; allowStaffDeleteWaiting?: boolean; capacityPaused?: boolean; globalPaused?: boolean;
  station: string; links: ReturnType<typeof stationLinks>;
};

const input = "min-h-11 w-full rounded-xl border border-input bg-card px-3 text-foreground focus-visible:outline-2 focus-visible:outline-ring";
const control = "cursor-pointer font-label text-gold-on-light underline-offset-4 hover:underline";
const card = "space-y-3 rounded-xl border border-border bg-card p-4";

async function submit(data: object): Promise<void> {
  const response = await fetch("/api/panel/equipo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  const result = await response.json() as { error?: string };
  if (!response.ok) throw new Error(result.error ?? "No se pudo guardar el cambio.");
}

export function TeamAccess({ profiles, ownerId }: { profiles: Profile[]; ownerId: string }) {
  const ownerHasPin = profiles.some((profile) => profile.id === ownerId && profile.pinStatus === "Activo");
  return (
    <div className="mt-6 space-y-4">
      <details className={card}>
        <summary className={control}>Nuevo miembro del equipo</summary>
        <ProfileForm />
      </details>
      <ul className="grid gap-4 lg:grid-cols-2">
        {profiles.map((profile) => (
          <li key={profile.id} className={card}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="font-headline text-title-md">{profile.name}</h2>
                <p className="text-sm text-muted-foreground">{profile.station} · {STAFF_AREA_LABEL[profile.area]}{profile.role === "OWNER" ? " · Dueño" : ""}{profile.isActive ? "" : " · Inactivo"}</p>
              </div>
              <span className={cn("rounded-full px-3 py-1 font-label text-sm",
                profile.pinStatus === "Activo" ? "bg-emerald-100 text-emerald-900" :
                  profile.pinStatus === "Sin PIN" ? "bg-amber-100 text-amber-900" : "bg-red-100 text-red-900")}>PIN: {profile.pinStatus}</span>
            </div>
            <p className="text-sm text-muted-foreground">{profile.pinChanged ? `Último cambio de PIN · ${profile.pinChanged}` : "Aún no registra cambios de PIN"}</p>
            {!profile.isActive && profile.upcoming > 0 && <p role="status" className="text-sm text-muted-foreground">
              Tiene {profile.upcoming === 1 ? "1 cita por venir" : `${profile.upcoming} citas por venir`}: sigue en la agenda hasta que la gestiones.
            </p>}
            <details className="border-t border-border pt-3">
              <summary className={control}>Editar perfil</summary>
              <ProfileForm profile={profile} />
            </details>
            <details>
              <summary className={control}>{profile.pinStatus === "Sin PIN" ? "Asignar PIN" : profile.pinStatus === "Bloqueado" ? "Desbloquear con nuevo PIN" : "Cambiar PIN"}</summary>
              <PinForm profile={profile} ownPin={profile.id === ownerId} ownerHasPin={ownerHasPin} />
            </details>
            {profile.role === "STAFF" && <PermissionControls profile={profile} />}
            {profile.isActive && <AbsenceControls staffId={profile.id} name={profile.name} absenceId={profile.absenceId} paused={profile.capacityPaused} globalPaused={profile.globalPaused} expanded />}
            <StationShare links={profile.links} name={profile.name} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function PermissionControls({ profile }: { profile: Profile }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [values, setValues] = useState({
    allowStaffVoidActiveCut: profile.allowStaffVoidActiveCut ?? false,
    allowStaffDeleteWaiting: profile.allowStaffDeleteWaiting ?? true,
  });
  async function change(permission: keyof typeof values, allowed: boolean) {
    setBusy(true);
    setStatus("");
    try {
      await submit({ type: "permission", id: profile.id, permission, allowed });
      setValues((previous) => ({ ...previous, [permission]: allowed }));
      setStatus("Permiso actualizado");
      router.refresh();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "No se pudo guardar el permiso.");
    } finally { setBusy(false); }
  }
  return <section className="space-y-3 border-t border-border pt-3" aria-label="Permisos del profesional">
    <h3 className="font-semibold">Permisos del profesional</h3>
    <label className="flex items-start justify-between gap-3">
      <span><span className="block font-medium">Puede anular cortes en silla</span><span className="block text-sm text-muted-foreground">Apagado por defecto. Si está apagado, solo puede enviar un reporte a Luis.</span><span className="text-xs font-semibold">{values.allowStaffVoidActiveCut ? "Permitido" : "Solo reporta"}</span></span>
      <input type="checkbox" role="switch" aria-label="Puede anular cortes en silla" checked={values.allowStaffVoidActiveCut} disabled={busy} onChange={(event) => void change("allowStaffVoidActiveCut", event.target.checked)} className="mt-1 size-5 accent-primary" />
    </label>
    <label className="flex items-start justify-between gap-3">
      <span><span className="block font-medium">Puede quitar clientes de la espera</span><span className="block text-sm text-muted-foreground">Encendido por defecto. Desactívalo para restringir bajas de la fila.</span></span>
      <input type="checkbox" role="switch" aria-label="Puede quitar clientes de la espera" checked={values.allowStaffDeleteWaiting} disabled={busy} onChange={(event) => void change("allowStaffDeleteWaiting", event.target.checked)} className="mt-1 size-5 accent-primary" />
    </label>
    {status && <p role="status" className="text-sm">{status}</p>}
  </section>;
}

function ProfileForm({ profile }: { profile?: Profile }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const areas = STAFF_AREAS.filter((area) => fields.getAll("areas").includes(area));
    if (areas.length === 0) { setStatus("Elige al menos un área."); return; }
    if (profile && areas.includes(profile.area)) areas.sort((a, b) => Number(b === profile.area) - Number(a === profile.area));
    setPending(true);
    setStatus("");
    try {
      await submit({ type: "profile", id: profile?.id, name: fields.get("name"), area: areas[0], areas, isActive: profile?.role === "OWNER" || fields.has("active") });
      if (!profile) form.reset();
      setStatus("Perfil guardado.");
      router.refresh();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "No se pudo guardar el perfil.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form aria-label={profile ? `Editar perfil de ${profile.name}` : "Nuevo perfil"} onSubmit={(event) => void save(event)} className="mt-3 space-y-2">
      <fieldset disabled={pending} className="grid gap-2 sm:grid-cols-2">
        <label>Nombre<input className={input} name="name" defaultValue={profile?.name} required maxLength={60} /></label>
        <fieldset className="space-y-1">
          <legend>Áreas</legend>
          {STAFF_AREAS.map((area) => <label key={area} className="flex min-h-11 items-center gap-2">
            <input type="checkbox" name="areas" value={area} defaultChecked={(profile?.areas ?? ["BARBERIA"]).includes(area)} />{STAFF_AREA_LABEL[area]}
          </label>)}
        </fieldset>
        {profile?.role !== "OWNER" && <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="active" defaultChecked={profile?.isActive ?? true} />Perfil activo</label>}
      </fieldset>
      <button className={primaryButtonClass} disabled={pending} type="submit">{pending ? "Guardando…" : "Guardar perfil"}</button>
      {status && <p role="status" className="text-sm">{status}</p>}
    </form>
  );
}

function PinForm({ profile, ownPin, ownerHasPin }: { profile: Profile; ownPin: boolean; ownerHasPin: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [method, setMethod] = useState<"pin" | "password">(ownerHasPin ? "pin" : "password");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const modal = useRef<HTMLDialogElement>(null);
  const length = pinLength(profile.role);

  useEffect(() => {
    if (saved && !modal.current?.open) modal.current?.showModal();
  }, [saved]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setPending(true);
    setError("");
    try {
      await submit({ type: "pin", id: profile.id, pin: fields.get("newPin"), method, credential: fields.get("credential") });
      form.reset();
      setSaved(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "No se pudo guardar el PIN.");
    } finally {
      setPending(false);
    }
  }

  function closeConfirmation() {
    setSaved(false);
    if (ownPin) router.replace("/panel/entrar");
    router.refresh();
  }

  return (
    <>
      <form onSubmit={(event) => void save(event)} className="mt-3 space-y-2">
        <fieldset disabled={pending} className="space-y-2">
          <label className="block">Nuevo PIN de {length} dígitos<input className={input} name="newPin" type="password" inputMode="numeric" autoComplete="new-password" required pattern={`[0-9]{${length}}`} maxLength={length} /></label>
          <label className="block">Confirmar como Luis<select className={input} value={method} onChange={(e) => setMethod(e.target.value === "pin" ? "pin" : "password")}>
            {ownerHasPin && <option value="pin">PIN de Luis</option>}<option value="password">Contraseña maestra</option>
          </select></label>
          <label className="block">{method === "pin" ? "PIN de Luis" : "Contraseña maestra"}<input className={input} name="credential" type="password" autoComplete="current-password" inputMode={method === "pin" ? "numeric" : undefined} required maxLength={method === "pin" ? 6 : 200} /></label>
        </fieldset>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <button type="submit" className={primaryButtonClass} disabled={pending}>{pending ? "Guardando…" : "Guardar PIN"}</button>
      </form>
      {saved && <dialog ref={modal} onClose={closeConfirmation} aria-label="PIN guardado" className="m-auto w-11/12 max-w-sm rounded-xl border border-border bg-card p-6 text-foreground backdrop:bg-black/60">
        <div className="space-y-3"><h3 className="font-headline text-title-md">PIN de {profile.name} guardado</h3><p className="text-sm text-muted-foreground">Las sesiones anteriores se han cerrado.</p><button type="button" className={primaryButtonClass} onClick={() => modal.current?.close()}>Cerrar</button></div>
      </dialog>
      }
    </>
  );
}
