"use client";

import Image from "next/image";
import { useId, useRef, useState } from "react";
import type { stationLinks } from "@/presentation/lib/station-links";

const buttonClass = "min-h-11 rounded-lg border border-gold/40 px-3 font-semibold text-gold hover:bg-gold/10 focus-visible:outline-2 focus-visible:outline-gold";

export function StationShare({ links, name }: { links: ReturnType<typeof stationLinks>; name: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fallback = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [copy, setCopy] = useState<"idle" | "copied" | "manual">("idle");
  const [image, setImage] = useState<{ url: string; data: string } | null>(null);
  const [qrError, setQrError] = useState(false);

  async function openQr(url: string) {
    dialog.current?.showModal();
    if (image?.url === url) return;
    setQrError(false);
    try {
      const { stationQr } = await import("@/presentation/lib/station-qr");
      setImage({ url, data: await stationQr(url) });
    } catch {
      setQrError(true);
    }
  }

  async function copyLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopy("copied");
    } catch {
      setCopy("manual");
    }
  }

  return (
    <section className="space-y-3 rounded-xl border border-dark-outline bg-dark-elevated p-4 text-on-dark-elevated">
      <h3 className="font-headline text-base">Mi Enlace y QR de WhatsApp</h3>
      {links ? (
        <>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonClass} onClick={() => void copyLink(links.whatsapp)}>Copiar enlace</button>
            <button type="button" className={buttonClass} onClick={() => void openQr(links.whatsapp)}>QR para espejo</button>
          </div>
          {copy === "copied" && <p role="status" className="text-sm text-gold">Enlace copiado</p>}
          {copy === "manual" && <input ref={fallback} aria-label="Enlace para copiar" readOnly value={links.whatsapp}
            onFocus={() => fallback.current?.select()} className="w-full rounded border border-dark-outline bg-dark-canvas p-2 text-sm" />}
          <dialog ref={dialog} aria-labelledby={titleId}
            className="m-auto w-[min(90vw,24rem)] rounded-xl border border-dark-outline bg-dark-elevated p-5 text-on-dark-elevated backdrop:bg-black/70">
            <div className="flex items-center justify-between gap-3">
              <h4 id={titleId} className="font-headline text-lg">Reserva con {name}</h4>
              <form method="dialog"><button className={buttonClass}>Cerrar</button></form>
            </div>
            {image?.url === links.whatsapp ? (
              <>
                <Image src={image.data} alt={`Código QR para reservar con ${name}`} width={640} height={640}
                  unoptimized className="my-4 aspect-square w-full rounded bg-white" />
                <a href={image.data} download="reserva-whatsapp.png" className={`${buttonClass} inline-flex items-center`}>Descargar PNG</a>
              </>
            ) : <p role="status" className="py-4">{qrError ? "No se pudo generar el QR." : "Preparando el QR…"}</p>}
          </dialog>
        </>
      ) : <p className="text-sm text-dark-muted">Configura el número oficial de WhatsApp y activa el asistente para compartir el enlace.</p>}
    </section>
  );
}
