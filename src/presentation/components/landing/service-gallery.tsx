import { Baby, Crown, Eye, type LucideIcon, Scissors, Sparkles } from "lucide-react";
import Image from "next/image";
import type { Service } from "@/core/entities/catalog";
import { formatPrice } from "@/presentation/lib/format";
import { ArrowLinkIcon, arrowLink } from "./arrow-button";
import { BookLink } from "./book-link";
import { RevealGroup, RevealItem } from "./reveal";

const PHOTOS: [RegExp, string][] = [
  [/barba/i, "/images/barba.jpg"],
  [/navaja|afeit|ceja/i, "/images/navaja.jpg"],
  [/fade|degrad|máquina/i, "/images/maquina.jpg"],
  [/corte/i, "/images/tijeras.jpg"],
];

const ICONS: [RegExp, LucideIcon][] = [
  [/ceja/i, Eye],
  [/barba|afeit|navaja/i, Sparkles],
  [/ni[ñn]o/i, Baby],
  [/vip|premium|completo/i, Crown],
];

// Sin foto propia subida desde el panel, una de ejemplo elegida por el nombre del servicio.
export function photoFor(service: Pick<Service, "name">) {
  return PHOTOS.find(([pattern]) => pattern.test(service.name))?.[1] ?? "/images/hero.jpg";
}

const iconFor = (name: string): LucideIcon => ICONS.find(([p]) => p.test(name))?.[1] ?? Scissors;

/** Servicios en rejilla editorial; "Reservar" abre la reserva con ese servicio ya marcado. */
export function ServiceGallery({ services, assistant }: { services: Service[]; assistant?: string | null }) {
  if (services.length === 0) return <p className="text-dark-muted">Pronto publicaremos nuestros servicios.</p>;
  return (
    <RevealGroup as="ul" className="grid grid-cols-1 gap-x-8 gap-y-14 sm:grid-cols-2 lg:grid-cols-4">
      {services.toSorted((a, b) => b.priceCents - a.priceCents).map((s) => {
        const Icon = iconFor(s.name);
        return (
          <RevealItem as="li" key={s.id}>
            <article className="flex h-full flex-col items-start">
              <div className="relative aspect-[4/3] w-full bg-dark-elevated">
                <Image
                  src={s.imageUrl ?? photoFor(s)}
                  alt=""
                  fill
                  sizes="(min-width: 1024px) 25vw, (min-width: 640px) 50vw, 100vw"
                  className="object-cover"
                />
              </div>
              <Icon aria-hidden className="mt-6 size-5 text-gold" />
              <h3 className="mt-3 text-lg">{s.name}</h3>
              {s.description && <p className="mt-2 text-sm text-dark-muted">{s.description}</p>}
              <p className="mt-1 text-xs text-dark-muted tabular-nums">{s.durationMinutes} min</p>
              <p className="mt-4 font-heading text-lg font-bold tracking-[-0.01em]">{formatPrice(s.priceCents)}</p>
              <BookLink
                assistant={assistant}
                text={`Hola, quiero reservar un ${s.name}`}
                webHref={`/reservar?servicios=${s.id}`}
                className={`${arrowLink} mt-auto text-gold focus-visible:outline-gold`}
              >
                Reservar<span className="sr-only"> este servicio: {s.name}, {formatPrice(s.priceCents)}</span>
                <ArrowLinkIcon />
              </BookLink>
            </article>
          </RevealItem>
        );
      })}
    </RevealGroup>
  );
}
