"use client";

import { startTransition, useActionState, useState } from "react";
import type { AdminAction, AdminState } from "./admin-state";
import { PhotoField, type PhotoValue } from "./photo-field";
import { FormStatus, panelField, panelSave } from "./form-status";

export interface EditableField {
  name: string;
  label: string;
  inputMode?: "numeric" | "decimal";
  hint?: string;
  /** Con opciones es un selector; con `multiple`, casillas. El valor va como "a,b". */
  options?: { value: string; label: string }[];
  multiple?: boolean;
  textarea?: boolean;
  switch?: boolean;
  defaultValue?: string;
}

export interface EditableItem {
  id: string;
  title: string;
  subtitle?: string;
  active: boolean;
  values: Record<string, string>;
  photo?: PhotoValue;
}

type ListProps = { fields: EditableField[]; action: AdminAction };

/** Ficha de un elemento. Campos controlados: un error al guardar no borra lo escrito. */
export function ItemForm(props: ListProps & { item?: EditableItem; heading: string; onCancel?: () => void; photo?: PhotoValue }) {
  const { item, fields } = props;
  const blank = Object.fromEntries(fields.map((f) => [f.name, f.defaultValue ?? f.options?.[0].value ?? ""]));
  const [values, setValues] = useState(item?.values ?? blank);
  const [photoVersion, setPhotoVersion] = useState(0);
  const [active, setActive] = useState(item?.active ?? true);

  const [state, formAction, pending] = useActionState<AdminState, FormData>(async (prev, form) => {
    const result = await props.action(prev, form);
    if (result.ok) setPhotoVersion((v) => v + 1);
    if (!item && result.ok) {
      setValues(blank);
      setActive(true);
    }
    return result;
  }, {});

  const id = item?.id ?? "nuevo";
  return (
    <form
      // `action=` haría form.reset() al terminar y devolvería las casillas controladas a su valor inicial sin re-renderizar.
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        startTransition(() => formAction(form));
      }}
      aria-label={props.heading} className="space-y-3 rounded-2xl border border-border bg-card p-4">
      <input type="hidden" name="id" value={item?.id ?? ""} />
      <h3 className="font-heading text-xl wrap-anywhere">{props.heading}</h3>
      {item?.subtitle && <p className="-mt-2 text-sm text-muted-foreground">{item.subtitle}</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        {fields.map((field) => {
          const set = (value: string) => setValues({ ...values, [field.name]: value });
          const chosen = values[field.name].split(",");
          return (
            <div key={field.name} className={field.name === "name" || field.multiple || field.textarea ? "sm:col-span-3" : undefined}>
              {field.switch ? (
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                  <input type="hidden" name={field.name} value={values[field.name]} />
                  <span className="relative inline-flex h-6 w-11 shrink-0">
                    <input type="checkbox" role="switch" checked={values[field.name] === "true"} onChange={(event) => set(String(event.target.checked))} className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0" />
                    <span aria-hidden="true" className="pointer-events-none flex size-full rounded-full border-2 border-transparent bg-border peer-checked:bg-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary">
                      <span className={`size-5 rounded-full bg-background transition-transform duration-150 motion-reduce:transition-none ${values[field.name] === "true" ? "translate-x-5" : ""}`} />
                    </span>
                  </span>
                  {field.label}
                </label>
              ) : field.multiple ? (
                <fieldset>
                  <legend className="mb-1 text-sm">{field.label}</legend>
                  <div className="flex flex-wrap gap-x-6">
                    {field.options?.map((o) => (
                      <label key={o.value} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          name={field.name}
                          value={o.value}
                          checked={chosen.includes(o.value)}
                          onChange={(e) =>
                            set(field.options!.filter((x) => (x.value === o.value ? e.target.checked : chosen.includes(x.value))).map((x) => x.value).join(","))
                          }
                          className="size-5 accent-primary"
                        />
                        {o.label}
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : (
                <>
                  <label htmlFor={`${id}-${field.name}`} className="mb-1 block text-sm">
                    {field.label}
                  </label>
                  {field.textarea ? (
                    <textarea id={`${id}-${field.name}`} name={field.name} rows={2} maxLength={500} value={values[field.name]} onChange={(e) => set(e.target.value)} className={panelField} />
                  ) : field.options ? (
                    <select
                      id={`${id}-${field.name}`}
                      name={field.name}
                      value={values[field.name]}
                      onChange={(e) => set(e.target.value)}
                      className={panelField}
                    >
                      {field.options.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id={`${id}-${field.name}`}
                      name={field.name}
                      required
                      inputMode={field.inputMode}
                      value={values[field.name]}
                      onChange={(e) => set(e.target.value)}
                      className={panelField}
                    />
                  )}
                </>
              )}
              {field.hint && <p className="mt-1 text-xs text-muted-foreground">{field.hint}</p>}
            </div>
          );
        })}
      </div>
      {props.photo && <PhotoField key={photoVersion} photo={item?.photo ?? props.photo} id={`${id}-photo`} />}
      <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="active"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
          className="size-5 accent-primary"
        />
        Visible en la web
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={panelSave}>
          {pending ? "Guardando…" : item ? "Guardar" : "Añadir"}
        </button>
        {props.onCancel && (
          <button
            type="button"
            onClick={props.onCancel}
            className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border px-5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            Cancelar
          </button>
        )}
        <FormStatus state={state} />
      </div>
    </form>
  );
}
