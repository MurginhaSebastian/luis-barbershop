"use client";

import { useState, type FormEvent } from "react";
import { Delete } from "lucide-react";
import { pinLength, STAFF_AREA_LABEL, type StaffArea, type StaffRole } from "@/core/entities/staff-access";
import { primaryButtonClass } from "@/presentation/components/booking/styles";
import { cn } from "@/presentation/lib/utils";

type Profile = { slug: string; name: string; role: StaffRole; area: StaffArea };
const digits = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];
const keyClass = "min-h-12 rounded-xl border border-dark-outline bg-dark-elevated text-on-dark-canvas hover:border-gold focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-50";

export function PinLogin({ profiles }: { profiles: Profile[] }) {
  const [profile, setProfile] = useState<Profile>();
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const length = profile ? pinLength(profile.role) : 0;

  function select(selected: Profile) {
    setProfile(selected);
    setPin("");
    setError("");
  }

  async function enter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile || pin.length !== length || pending) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/panel/pin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug: profile.slug, pin }) });
      const result = await response.json() as { next?: string; error?: string };
      if (response.ok && (result.next === "/panel" || result.next === "/panel/mi-silla")) {
        window.location.assign(result.next);
        return;
      }
      setError(result.error ?? "No se pudo iniciar sesión.");
    } catch {
      setError("No se pudo conectar con el panel. Inténtalo de nuevo.");
    } finally {
      setPin("");
      setPending(false);
    }
  }

  if (!profiles.length) return <p className="mt-6 text-dark-muted">Todavía no hay perfiles de acceso activos.</p>;
  return (
    <form onSubmit={(event) => void enter(event)} className="mt-6 space-y-4">
      <fieldset disabled={pending} className="grid grid-cols-2 gap-2">
        <legend className="mb-2 font-label text-label-lg">Elige tu perfil</legend>
        {profiles.map((item) => (
          <button key={item.slug} type="button" aria-pressed={profile?.slug === item.slug} onClick={() => select(item)}
            className={cn(keyClass, "px-3 py-2 text-left", profile?.slug === item.slug && "border-gold text-gold")}>
            <span className="block font-label">{item.name}</span>
            <span className="text-sm text-dark-muted">{STAFF_AREA_LABEL[item.area]}</span>
          </button>
        ))}
      </fieldset>
      {profile && (
        <fieldset disabled={pending} className="space-y-3">
          <label className="block font-label" htmlFor="profile-pin">PIN de {length} dígitos</label>
          <input id="profile-pin" type="password" inputMode="numeric" autoComplete="off" maxLength={length} value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/gu, "").slice(0, length))}
            aria-invalid={Boolean(error)} className="h-12 w-full rounded-xl border border-dark-outline bg-dark-elevated px-4 text-center text-xl tracking-[.4em] focus-visible:outline-2 focus-visible:outline-gold" />
          <div className="grid grid-cols-3 gap-2" aria-label="Teclado numérico">
            {digits.map((digit) => (
              <button key={digit} type="button" className={cn(keyClass, "text-lg", digit === "0" && "col-start-2")}
                onClick={() => setPin((entered) => (entered + digit).slice(0, length))}>{digit}</button>
            ))}
            <button type="button" aria-label="Borrar último dígito" className={`${keyClass} flex items-center justify-center`} onClick={() => setPin((entered) => entered.slice(0, -1))}>
              <Delete className="size-5" aria-hidden />
            </button>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <button type="submit" className={`${primaryButtonClass} w-full`} disabled={pin.length !== length || pending}>{pending ? "Entrando…" : "Entrar"}</button>
        </fieldset>
      )}
    </form>
  );
}
