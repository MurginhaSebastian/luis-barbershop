"use client";

import Image from "next/image";
import { startTransition, useActionState, useRef, useState } from "react";
import type { AdminAction, AdminState } from "./admin-state";
import { FormStatus, panelGold } from "./form-status";

const MAX_BYTES = 5 * 1024 * 1024;

export interface PhotoSlot {
  /** "hero", "service:<id>" o "product:<id>": qué foto cambia. */
  target: string;
  label: string;
  /** Dónde se ve esa foto, si no es evidente. */
  hint?: string;
  current?: string | null;
  /** Foto de ejemplo; sin ella (productos) la casilla muestra "Sin foto". */
  fallback?: string;
}

/** Una foto de la web: la actual (o la de ejemplo), subir otra y volver a la de ejemplo. */
function PhotoForm({ slot, upload, remove }: { slot: PhotoSlot; upload: AdminAction; remove: AdminAction }) {
  const [state, uploadAction, uploading] = useActionState<AdminState, FormData>(upload, {});
  const [removeState, removeAction, removing] = useActionState<AdminState, FormData>(remove, {});
  const [tooBig, setTooBig] = useState(false);
  const [fileName, setFileName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const src = slot.current ?? slot.fallback;
  const id = `foto-${slot.target.replace(":", "-")}`;

  return (
    <li className="flex flex-col gap-3 rounded-md border border-light-outline bg-light-card p-4 text-on-light-card">
      <h3 className="text-base font-semibold wrap-anywhere">{slot.label}</h3>
      {slot.hint && <p className="text-sm text-light-muted">{slot.hint}</p>}
      <div className="relative aspect-video overflow-hidden rounded-sm ring-1 ring-light-outline">
        {src ? (
          <Image
            src={src}
            alt={`Foto actual: ${slot.label}`}
            fill
            sizes="(min-width: 1024px) 30vw, (min-width: 768px) 40vw, 90vw"
            className="object-cover"
          />
        ) : (
          <span className="flex size-full items-center justify-center bg-light-canvas text-sm text-light-muted">Sin foto</span>
        )}
        {!slot.current && slot.fallback && (
          <span className="absolute top-2 left-2 rounded-full bg-dark-canvas px-3 py-1 text-xs font-semibold text-gold">Foto de ejemplo</span>
        )}
      </div>
      <form
        // Sin `action=`, como el resto del panel; el archivo ya va dentro del FormData cuando se limpia el campo.
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const data = new FormData(form);
          form.reset();
          setTooBig(false);
          setFileName("");
          startTransition(() => uploadAction(data));
        }}
        aria-label={`Subir foto: ${slot.label}`}
        className="space-y-2"
      >
        <input type="hidden" name="target" value={slot.target} />
        <label htmlFor={id} className="block text-sm">
          Nueva foto (JPG, PNG o WebP, hasta 5 MB)
        </label>
        <input
          ref={inputRef}
          id={id}
          name="file"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          required
          onChange={(e) => { setTooBig((e.target.files?.[0]?.size ?? 0) > MAX_BYTES); setFileName(e.target.files?.[0]?.name ?? ""); }}
          className="sr-only"
        />
        <button type="button" onClick={() => inputRef.current?.click()} className="min-h-10 rounded-sm border border-light-outline bg-light-canvas px-4 text-sm font-semibold">Elegir foto</button>
        <p className="text-sm text-light-muted wrap-anywhere">{fileName || "Sin archivo seleccionado"}</p>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={uploading || tooBig} className={panelGold}>
            {uploading ? "Subiendo…" : "Subir foto"}
          </button>
          <FormStatus state={tooBig ? { error: "La foto pesa más de 5 MB." } : state} />
        </div>
      </form>
      {slot.current && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            startTransition(() => removeAction(data));
          }}
        >
          <input type="hidden" name="target" value={slot.target} />
          <button
            type="submit"
            disabled={removing}
            className="inline-flex min-h-10 cursor-pointer items-center rounded-sm border border-light-outline bg-light-canvas px-4 text-sm font-semibold transition-colors duration-150 hover:border-gold-on-light focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-on-light disabled:cursor-wait disabled:opacity-50 motion-reduce:transition-none"
          >
            {slot.fallback ? "Volver a la foto de ejemplo" : "Quitar foto"}
          </button>
        </form>
      )}
      {/* Fuera del formulario: al quitar la foto el botón desaparece, pero la confirmación debe verse. */}
      <FormStatus state={removeState} />
    </li>
  );
}

export function PhotoEditor({ slots, upload, remove }: { slots: PhotoSlot[]; upload: AdminAction; remove: AdminAction }) {
  return (
    <ul className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {slots.map((slot) => (
        <PhotoForm key={slot.target} slot={slot} upload={upload} remove={remove} />
      ))}
    </ul>
  );
}
