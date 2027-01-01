"use client";

import Image from "next/image";
import { Pencil, Plus, ShieldCheck } from "lucide-react";
import { startTransition, useEffect, useRef, useState } from "react";
import { cn } from "@/presentation/lib/utils";
import type { AdminAction, AdminState } from "./admin-state";
import { type EditableField, type EditableItem, ItemForm } from "./editable-list";
import type { PhotoValue } from "./photo-field";
import { FormStatus, panelSave } from "./form-status";

export interface CatalogItem extends EditableItem {
  /** Texto bajo el nombre, p. ej. "30 min". */
  meta?: string;
  description?: string;
  /** Precio ya formateado, arriba a la derecha. */
  price?: string;
  badge?: { label: string; tone: "dark" | "spa" };
  /** Varias insignias (p. ej. las dos áreas de un profesional). */
  badges?: { label: string; tone: "dark" | "spa" }[];
  /** Muestra la inicial del título en un círculo. */
  avatar?: boolean;
  /** Perfil fijo: sin interruptor ni Editar, con esta nota. */
  lockedNote?: string;
  /** Texto solo para lectores de pantalla. */
  srLabel?: string;
  /** Valor que compara el filtro. */
  group?: string;
}

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-on-light";

/** Diálogo modal nativo: Esc lo cierra y el navegador devuelve el foco al botón que lo abrió. */
export function FormDialog(props: { open: boolean; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (props.open && !dialog.open) dialog.showModal();
    if (!props.open && dialog.open) dialog.close();
  }, [props.open]);
  return (
    <dialog
      ref={ref}
      onClose={props.onClose}
      className="m-auto w-[calc(100%-2rem)] max-w-xl bg-transparent p-0 text-foreground backdrop:bg-black/60"
    >
      {props.open && props.children}
    </dialog>
  );
}

function Badge({ badge }: { badge: { label: string; tone: "dark" | "spa" } }) {
  return (
    <span
      className={cn(
        "self-start rounded-sm px-2.5 py-0.5 text-xs font-semibold tracking-wider uppercase",
        badge.tone === "spa" ? "border border-spa-outline bg-spa-surface text-spa-primary" : "bg-dark-canvas text-gold",
      )}
    >
      {badge.label}
    </span>
  );
}

function Card({ item, fields, action, states, remove }: { item: CatalogItem; fields: EditableField[]; action: AdminAction; states: [string, string]; remove?: AdminAction }) {
  const [active, setActive] = useState(item.active);
  const [seen, setSeen] = useState(item.active);
  const [state, setState] = useState<AdminState>({});
  const [pending, setPending] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteState, setDeleteState] = useState<AdminState>({});
  // Si el servidor trae otro valor (p. ej. tras editar), el interruptor lo sigue.
  if (seen !== item.active) {
    setSeen(item.active);
    setActive(item.active);
  }

  // La acción exige el formulario completo: se envía con los valores actuales y `active` invertido.
  function toggle(next: boolean) {
    const form = new FormData();
    form.set("id", item.id);
    for (const field of fields) if (!field.switch) form.set(field.name, item.values[field.name]);
    if (next) form.set("active", "on");
    setActive(next);
    setPending(true);
    setState({});
    startTransition(async () => {
      const result = await action({}, form);
      if (result.error) setActive(!next);
      setState(result);
      setPending(false);
    });
  }

  return (
    <article className="flex flex-col justify-between gap-4 rounded-md border border-light-outline bg-light-card p-4 text-on-light-card sm:p-5">
      <div className="flex items-start justify-between gap-3">
        {item.photo && (item.photo.current || item.photo.fallback) && (
          <div className="relative size-20 shrink-0 overflow-hidden rounded-sm bg-light-canvas sm:size-24">
            <Image src={item.photo.current ?? item.photo.fallback!} alt="" fill sizes="96px" className="object-cover" />
            {!item.photo.current && <span className="absolute inset-x-0 bottom-0 bg-dark-canvas/85 px-1 py-0.5 text-center text-[10px] text-gold">Foto de ejemplo</span>}
          </div>
        )}
        {item.avatar && (
          <span
            aria-hidden="true"
            className="flex size-12 shrink-0 items-center justify-center rounded-full border border-light-outline bg-light-canvas font-heading text-xl"
          >
            {item.title.charAt(0).toUpperCase()}
          </span>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {item.badge && <Badge badge={item.badge} />}
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold wrap-anywhere">{item.title}</h2>
            {item.lockedNote && <Badge badge={{ label: "Dueño", tone: "dark" }} />}
          </div>
          {item.srLabel && <span className="sr-only">{item.srLabel}</span>}
          {item.badges?.map((b) => <Badge key={b.label} badge={b} />)}
          {item.description && <p className="line-clamp-2 text-sm text-light-muted wrap-anywhere">{item.description}</p>}
          {item.meta && <p className="text-sm text-light-muted tabular-nums">{item.meta}</p>}
        </div>
        {item.price && <span className="shrink-0 text-lg font-semibold tabular-nums">{item.price}</span>}
      </div>
      {item.lockedNote ? (
        <p className="flex items-center gap-2 border-t border-light-outline pt-3 text-sm text-light-muted">
          <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
          {item.lockedNote}
        </p>
      ) : (
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-light-outline pt-3">
        <label className="flex cursor-pointer items-center gap-2.5 text-sm">
          <span className="relative inline-flex h-6 w-11 shrink-0">
            <input
              type="checkbox"
              role="switch"
              checked={active}
              disabled={pending}
              aria-label={`${states[active ? 0 : 1]}: ${item.title}`}
              onChange={(e) => toggle(e.target.checked)}
              className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0 disabled:cursor-wait"
            />
            <span
              aria-hidden="true"
              className={cn(
                "pointer-events-none inline-flex size-full rounded-full border-2 border-transparent transition-colors duration-150 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-gold-on-light peer-disabled:opacity-50 motion-reduce:transition-none",
                active ? "bg-dark-canvas" : "bg-light-outline",
              )}
            >
              <span
                className={cn(
                  "inline-block size-5 rounded-full transition-transform duration-150 motion-reduce:transition-none",
                  active ? "translate-x-5 bg-gold" : "translate-x-0 bg-light-card",
                )}
              />
            </span>
          </span>
          <span className={active ? "" : "text-light-muted"}>{states[active ? 0 : 1]}</span>
        </label>
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setEditing(true)}
          className={cn(
            "inline-flex min-h-11 items-center gap-1.5 rounded-sm border border-light-outline bg-light-canvas px-3 text-sm font-semibold transition-colors duration-150 hover:border-gold-on-light motion-reduce:transition-none",
            FOCUS,
          )}
        >
          <Pencil className="size-4" aria-hidden="true" />
          Editar
        </button>
        {remove && <button type="button" aria-haspopup="dialog" onClick={() => { setDeleteState({}); setDeleting(true); }}
          className="min-h-9 rounded-sm border border-light-outline px-3 text-sm font-semibold text-red-700">Eliminar</button>}
      </div>
      )}
      <FormStatus state={state} />
      {!item.lockedNote && (
      <FormDialog open={editing} onClose={() => setEditing(false)}>
        <ItemForm item={item} heading={item.title} fields={fields} action={action} photo={item.photo} onCancel={() => setEditing(false)} />
      </FormDialog>
      )}
      {remove && <FormDialog open={deleting} onClose={() => setDeleting(false)}>
        <div className="space-y-4 rounded-md border border-border bg-card p-5">
          <h3 className="font-heading text-xl">Eliminar {item.title}</h3>
          <p>¿Confirmas que quieres eliminar este elemento del catálogo? Si tiene historial de citas, se conservará.</p>
          <div className="flex flex-wrap gap-3">
            <button type="button" disabled={pending} className={panelSave} onClick={() => {
              const form = new FormData();
              form.set("id", item.id);
              setPending(true);
              startTransition(async () => {
                const result = await remove({}, form);
                setDeleteState(result);
                setPending(false);
                if (result.ok) setDeleting(false);
              });
            }}>Confirmar eliminación</button>
            <button type="button" disabled={pending} onClick={() => setDeleting(false)} className="min-h-11 rounded-full border px-4">Cancelar</button>
            {deleteState.error && active && <button type="button" disabled={pending} onClick={() => { toggle(false); setDeleting(false); }}
              className="min-h-11 rounded-full border px-4">Ocultar</button>}
          </div>
          <FormStatus state={deleteState} />
        </div>
      </FormDialog>}
    </article>
  );
}

/** Rejilla de tarjetas con filtro, interruptor Visible/Oculto y alta; sirve para servicios, productos y profesionales. */
export function CatalogGrid(props: {
  title: string;
  note?: string;
  items: CatalogItem[];
  fields: EditableField[];
  action: AdminAction;
  remove?: AdminAction;
  photo?: PhotoValue;
  addLabel: string;
  addHeading: string;
  filters?: { value: string; label: string }[];
  /** Rótulos del interruptor: [encendido, apagado]. */
  states?: [string, string];
}) {
  const [filter, setFilter] = useState("");
  const [adding, setAdding] = useState(false);
  const shown = props.items.filter((i) => !filter || i.group === filter);
  const tabs = props.filters ? [{ value: "", label: "Todos" }, ...props.filters] : [];
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-light-outline bg-light-card px-4 py-2.5 text-on-light-card sm:px-6">
        <div className="flex flex-wrap items-center gap-4">
          <h1 className="font-heading text-3xl">{props.title}</h1>
          {tabs.length > 0 && (
            <div className="inline-flex flex-wrap items-center rounded-sm border border-light-outline bg-light-canvas p-0.5">
              {tabs.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  aria-pressed={filter === t.value}
                  onClick={() => setFilter(t.value)}
                  className={cn(
                    "min-h-8 rounded-sm px-3 text-sm font-semibold transition-colors duration-150 motion-reduce:transition-none",
                    FOCUS,
                    filter === t.value ? "bg-dark-canvas text-on-dark-canvas" : "text-light-muted hover:text-on-light-card",
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setAdding(true)}
          className={cn(
            "inline-flex min-h-11 items-center gap-1 rounded-sm bg-gold px-4 text-sm font-semibold text-on-gold transition-opacity duration-150 hover:opacity-90 motion-reduce:transition-none",
            FOCUS,
          )}
        >
          <Plus className="size-4" aria-hidden="true" />
          {props.addLabel}
        </button>
      </header>
      {props.note && <p className="mt-3 text-sm text-light-muted">{props.note}</p>}
      <FormDialog open={adding} onClose={() => setAdding(false)}>
        <ItemForm heading={props.addHeading} fields={props.fields} action={props.action} photo={props.photo} onCancel={() => setAdding(false)} />
      </FormDialog>
      <div className="mt-4 grid grid-cols-1 items-stretch gap-4 md:grid-cols-2">
        {shown.map((item) => (
          <Card key={item.id} item={item} fields={props.fields} action={props.action} remove={props.remove} states={props.states ?? ["Visible", "Oculto"]} />
        ))}
      </div>
    </>
  );
}
