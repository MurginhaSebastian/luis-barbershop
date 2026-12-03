import { Flower2, MessageCircle, type LucideIcon, Scissors, Zap } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { ArrowLabel, arrowBtn } from "./arrow-button";
import { HeroVideo } from "./hero-video";
import { Magnetic } from "./reveal";
import { container } from "./styles";

const step = (i: number) => ({ "--i": i }) as CSSProperties;

/**
 * Portada a sangre, detrás de la cabecera. El marco (textos y envoltorios) es estático; lo que depende de los
 * ajustes entra por los huecos, cada uno con su `<Suspense>` en `page.tsx`, para que no se vuelva a montar.
 * `media`: póster y video; `actions`: los botones; `corners`: dirección y redes (desde `sm`).
 */
export function Hero({ media, actions, corners }: { media: ReactNode; actions: ReactNode; corners?: ReactNode }) {
  return (
    <section
      data-hero
      className="relative isolate -mt-[var(--header-h)] flex min-h-[calc(100svh-var(--topbar-h)-var(--mobilebar-h))] flex-col items-center justify-center overflow-hidden bg-dark-canvas text-on-dark-canvas"
    >
      <div className="hero-bg absolute inset-0 -z-20">{media}</div>
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-b from-dark-canvas/55 via-dark-canvas/30 to-dark-canvas/70" />
      <div className={`${container} relative z-10 flex flex-col items-center pt-[calc(var(--header-h)+32px)] pb-24 text-center`}>
        <p className="hero-fade text-xs uppercase tracking-[0.2em] text-gold" style={step(0)}>
          Estilo clásico · Trujillo
        </p>
        <h1 className="mt-4 w-full text-[clamp(2rem,10.5vw,7.5rem)] leading-[0.95]">
          <span className="block overflow-hidden">
            <span className="hero-line block text-gold" style={step(0)}>D&apos;luiss</span>
          </span>
          <span className="block overflow-hidden">
            <span className="hero-line block" style={step(1)}>Barber Shop</span>
          </span>
        </h1>
        <p className="hero-fade mt-6 max-w-md text-sm text-on-dark-canvas/85 sm:text-base" style={step(1)}>
          Cortes de precisión, fades limpios y reserva en un minuto, sin crear cuenta.
        </p>
        <div className="hero-fade mt-8 flex flex-wrap justify-center gap-3" style={step(2)}>
          {actions}
        </div>
      </div>
      {corners && (
        <div className="hero-fade absolute inset-x-0 bottom-0 z-10" style={step(3)}>
          {corners}
        </div>
      )}
      {/* Del color de la franja de ventajas, que viene justo debajo. */}
      <a
        href="#servicios"
        aria-label="Scroll: bajar a los servicios"
        className="absolute bottom-0 left-1/2 z-10 flex h-[72px] w-36 -translate-x-1/2 items-center justify-center rounded-t-full bg-dark-elevated pt-4 text-[10px] font-semibold uppercase tracking-[0.2em] text-on-dark-elevated focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-gold"
      >
        Scroll
      </a>
    </section>
  );
}

/** Póster y video; sin foto subida, el fotograma de ejemplo. */
export function HeroMedia({ image }: { image?: string }) {
  return (
    <>
      <Image src={image ?? "/videos/portadas.jpg"} alt="" fill sizes="100vw" loading="eager" fetchPriority="high" className="object-cover" />
      <HeroVideo />
    </>
  );
}

/** Reservar (al asistente de WhatsApp si hay, si no a la web) y "Ver servicios". */
export function HeroActions({ assistantHref }: { assistantHref?: string }) {
  return (
    <>
      {assistantHref ? (
        <Magnetic>
          <a href={assistantHref} target="_blank" rel="noopener noreferrer" className={arrowBtn("gold")}>
            <ArrowLabel>
              <MessageCircle aria-hidden className="mr-2 size-5" />
              Reservar por WhatsApp
            </ArrowLabel>
          </a>
        </Magnetic>
      ) : (
        <Magnetic>
          <Link href="/reservar" className={arrowBtn("gold")}>
            <ArrowLabel>Reservar cita</ArrowLabel>
          </Link>
        </Magnetic>
      )}
      <a href="#servicios" className={arrowBtn("dark")}>
        <ArrowLabel>Ver servicios</ArrowLabel>
      </a>
    </>
  );
}

/** Franja de ventajas bajo el hero (texto de marca, no datos). */
export function HeroPerks({ assistantHref }: { assistantHref?: string }) {
  const perks: { label: string; Icon: LucideIcon }[] = [
    { label: "Barberos expertos", Icon: Scissors },
    { label: assistantHref ? "Reserva por WhatsApp" : "Reserva en línea", Icon: MessageCircle },
    { label: "Sin crear cuenta", Icon: Zap },
    { label: "Barbería y Spa", Icon: Flower2 },
  ];
  return (
    <section aria-label="Ventajas" className="border-y border-gold/40 bg-dark-elevated text-on-dark-elevated">
      <ul className={`${container} grid grid-cols-1 py-6 lg:grid-cols-4`}>
        {perks.map(({ label, Icon }) => (
          <li
            key={label}
            className="flex items-center gap-4 border-b border-dark-outline py-4 text-xs font-semibold uppercase tracking-[0.12em] last:border-b-0 lg:justify-center lg:border-b-0 lg:border-l lg:py-2 lg:first:border-l-0"
          >
            <Icon aria-hidden className="size-5 shrink-0 text-gold" />
            <span>{label}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
