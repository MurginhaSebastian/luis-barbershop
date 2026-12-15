"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { pinLength, STAFF_AREA_LABEL, STAFF_AREAS, type StaffArea, type StaffRole } from "@/core/entities/staff-access";
import { primaryButtonClass } from "@/presentation/components/booking/styles";

type Profile = {
  id: string; name: string; role: StaffRole; area: StaffArea; isActive: boolean;
  pinStatus: "Activo" | "Sin PIN" | "Bloqueado"; pinChanged: string | null;
};

const input = "min-h-11 w-full rounded-xl border border-input bg-card px-3 text-foreground focus-visible:outline-2 focus-visible:outline-ring";
const control = "cursor-pointer font-label text-gold-on-light underline-offset-4 hover:underline";
const card = "space-y-3 rounded-xl border border-border bg-card p-4";

async function submit(data: object): Promise<{ pin?: string }> {
  const response = await fetch("/api/panel/equipo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  const result = await response.json() as { pin?: string; error?: string };
  if (!response.ok) throw new Error(result.error ?? "No se pudo guardar el cambio.");
  return result;
}

export function TeamAccess({ profiles, ownerId }: { profiles: Profile[]; ownerId: string }) {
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
                <p className="text-sm text-muted-foreground">{STAFF_AREA_LABEL[profile.area]}{profile.role === "OWNER" ? " · Dueño" : ""}{profile.isActive ? "" : " · Inactivo"}</p>
              </div>
              <span className="rounded-full bg-secondary px-3 py-1 font-label text-sm">{profile.pinStatus}</span>
            </div>
            <p className="text-sm text-muted-foreground">{profile.pinChanged ? `Último cambio de PIN · ${profile.pinChanged}` : "Aún no registra cambios de PIN"}</p>
            <details className="border-t border-border pt-3">
              <summary className={control}>Editar perfil</summary>
              <ProfileForm profile={profile} />
            </details>
            <details>
              <summary className={control}>{profile.pinStatus === "Sin PIN" ? "Asignar PIN" : profile.pinStatus === "Bloqueado" ? "Desbloquear con nuevo PIN" : "Cambiar PIN"}</summary>
              <PinForm profile={profile} ownPin={profile.id === ownerId} />
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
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
    setPending(true);
    setStatus("");
    try {
      await submit({ type: "profile", id: profile?.id, name: fields.get("name"), area: fields.get("area"), isActive: profile?.role === "OWNER" || fields.has("active") });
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
    <form onSubmit={(event) => void save(event)} className="mt-3 space-y-2">
      <fieldset disabled={pending} className="grid gap-2 sm:grid-cols-2">
        <label>Nombre<input className={input} name="name" defaultValue={profile?.name} required maxLength={60} /></label>
        <label>Área<select className={input} name="area" defaultValue={profile?.area ?? "BARBERIA"}>{STAFF_AREAS.map((area) => <option key={area} value={area}>{STAFF_AREA_LABEL[area]}</option>)}</select></label>
        {profile?.role !== "OWNER" && <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="active" defaultChecked={profile?.isActive ?? true} />Perfil activo</label>}
      </fieldset>
      <button className={primaryButtonClass} disabled={pending} type="submit">{pending ? "Guardando…" : "Guardar perfil"}</button>
      {status && <p role="status" className="text-sm">{status}</p>}
    </form>
  );
}

function PinForm({ profile, ownPin }: { profile: Profile; ownPin: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [generated, setGenerated] = useState(true);
  const [method, setMethod] = useState<"pin" | "password">("pin");
  const [error, setError] = useState("");
  const [reveal, setReveal] = useState<string>();
  const modal = useRef<HTMLDialogElement>(null);
  const length = pinLength(profile.role);

  useEffect(() => {
    if (reveal && !modal.current?.open) modal.current?.showModal();
  }, [reveal]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setPending(true);
    setError("");
    try {
      const { pin } = await submit({ type: "pin", id: profile.id, pin: generated ? undefined : fields.get("newPin"), method, credential: fields.get("credential") });
      if (!pin) throw new Error("No se pudo mostrar el PIN.");
      form.reset();
      setReveal(pin);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "No se pudo guardar el PIN.");
    } finally {
      setPending(false);
    }
  }

  function closeReveal() {
    setReveal(undefined);
    if (ownPin) window.location.assign("/panel/entrar");
    else router.refresh();
  }

  return (
    <>
      <form onSubmit={(event) => void save(event)} className="mt-3 space-y-2">
        <fieldset disabled={pending} className="space-y-2">
          <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={generated} onChange={(e) => setGenerated(e.target.checked)} />Generar PIN de {length} dígitos</label>
          {!generated && <label className="block">Nuevo PIN de {length} dígitos<input className={input} name="newPin" type="password" inputMode="numeric" autoComplete="new-password" required pattern={`[0-9]{${length}}`} maxLength={length} /></label>}
          <label className="block">Confirmar como Luis<select className={input} value={method} onChange={(e) => setMethod(e.target.value === "pin" ? "pin" : "password")}>
            <option value="pin">PIN de Luis</option><option value="password">Contraseña maestra</option>
          </select></label>
          <label className="block">{method === "pin" ? "PIN de Luis" : "Contraseña maestra"}<input className={input} name="credential" type="password" autoComplete="current-password" inputMode={method === "pin" ? "numeric" : undefined} required maxLength={method === "pin" ? 6 : 200} /></label>
        </fieldset>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <button type="submit" className={primaryButtonClass} disabled={pending}>{pending ? "Guardando…" : "Guardar PIN"}</button>
      </form>
      <dialog ref={modal} onClose={closeReveal} aria-label="PIN guardado" className="m-auto w-11/12 max-w-sm rounded-xl border border-border bg-card p-6 text-foreground backdrop:bg-black/60">
        {reveal && <div className="space-y-3"><h3 className="font-headline text-title-md">PIN de {profile.name}</h3><p className="font-mono text-3xl tracking-widest">{reveal}</p><p className="text-sm text-muted-foreground">Visible solo hasta cerrar este aviso.</p><button type="button" className={primaryButtonClass} onClick={() => modal.current?.close()}>Cerrar</button></div>}
      </dialog>
    </>
  );
}
