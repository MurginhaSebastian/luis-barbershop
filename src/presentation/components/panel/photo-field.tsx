"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { MAX_IMAGE_BYTES } from "@/core/entities/image";

export interface PhotoValue {
  current?: string | null;
  fallback?: string;
  canUpload: boolean;
}

export function PhotoField({ photo, id, required = false }: { photo: PhotoValue; id: string; required?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [remove, setRemove] = useState(false);
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);
  const image = (file && file.size <= MAX_IMAGE_BYTES ? preview : null) ?? (!remove ? photo.current : null) ?? photo.fallback;
  return (
    <div className="space-y-2">
      {image && <div className="relative h-28 w-40 overflow-hidden rounded-sm bg-light-canvas">
        <Image src={image} alt="Vista previa de la foto" unoptimized={image.startsWith("blob:")} fill sizes="160px" className="object-cover" />
      </div>}
      <label htmlFor={id} className="block text-sm">Nueva foto (JPG, PNG o WebP, hasta 5 MB)</label>
      <input ref={input} id={id} name="file" type="file" accept="image/jpeg,image/png,image/webp" required={required}
        disabled={!photo.canUpload} className="sr-only" onChange={(e) => {
          const selected = e.target.files?.[0] ?? null;
          setFile(selected);
          setRemove(false);
          setPreview(selected && selected.size <= MAX_IMAGE_BYTES ? URL.createObjectURL(selected) : null);
        }} />
      <button type="button" disabled={!photo.canUpload} onClick={() => input.current?.click()}
        className="min-h-10 rounded-sm border border-light-outline bg-light-canvas px-3 text-sm font-semibold disabled:opacity-50">
        Elegir foto
      </button>
      <p className="text-sm text-light-muted wrap-anywhere">{file?.name ?? "Sin archivo seleccionado"}</p>
      {file && file.size > MAX_IMAGE_BYTES && <p role="alert" className="text-sm text-destructive">La foto pesa más de 5 MB.</p>}
      {!photo.canUpload && <p className="text-sm text-muted-foreground">Falta configurar el almacenamiento de fotos.</p>}
      {!required && (photo.current || file) && !remove && (
        <button type="button" onClick={() => {
          setRemove(true);
          setFile(null);
          setPreview(null);
          if (input.current) input.current.value = "";
        }} className="min-h-9 text-sm font-semibold underline">
          {photo.fallback ? "Volver a la foto de ejemplo" : "Quitar foto"}
        </button>
      )}
      {remove && <input type="hidden" name="removePhoto" value="on" />}
    </div>
  );
}
