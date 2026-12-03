import { SHOP_NAME } from "@/core/entities/site";
import { MapPin, Package } from "lucide-react";
import Image from "next/image";
import type { Product } from "@/core/entities/catalog";
import type { BusinessHours } from "@/core/scheduling/availability";
import { WeeklyHours } from "@/presentation/components/shop/weekly-hours";
import { formatPrice } from "@/presentation/lib/format";
import { ArrowLabel, arrowBtn } from "./arrow-button";
import { BookLink } from "./book-link";
import { Magnetic, Parallax, Reveal, RevealGroup, RevealItem } from "./reveal";
import { SectionHeading } from "./section-heading";
import { container } from "./styles";

const pad = `${container} py-section-sm lg:py-section-lg`;

/** `image`: foto subida desde el panel; sin ella, la de ejemplo. Igual en Products y ClosingCta. */
export function About({ image }: { image?: string }) {
  return (
    <section id="nosotros" aria-labelledby="nosotros-t" className="scroll-mt-6 bg-dark-canvas text-on-dark-canvas">
      <div className={`${pad} grid items-center gap-12 lg:grid-cols-12 lg:gap-8`}>
        <Reveal className="relative lg:col-span-5">
          {/* Marco quieto, desplazado detrás de la foto; la foto se mueve dentro de su caja (parallax). */}
          <div aria-hidden className="absolute inset-0 translate-x-3 translate-y-3 border border-gold lg:translate-x-6 lg:translate-y-6" />
          <div className="relative aspect-[4/5] overflow-hidden bg-dark-elevated">
            <Parallax factor={1} className="absolute inset-x-0 top-0 h-[125%]">
              <Image src={image ?? "/images/sillon.jpg"} alt="La barbería por dentro" fill sizes="(min-width: 1024px) 40vw, 100vw" className="object-cover" />
            </Parallax>
          </div>
        </Reveal>
        <Reveal className="lg:col-span-6 lg:col-start-7">
          <SectionHeading eyebrow="Nosotros" title="Oficio de barbería, sin apuro" tone="dark" id="nosotros-t" />
          <p className="mt-6 max-w-prose font-body text-body-lg text-dark-muted">
            En {SHOP_NAME} cortamos como se aprende en la barbería: escuchando lo que quieres, con tijera,
            máquina y navaja, y tomándonos el tiempo que pide cada corte.
          </p>
          <p className="mt-4 max-w-prose font-body text-body-lg text-dark-muted">
            Reservas en línea, eliges a tu barbero y llegas a la hora. Así de simple.
          </p>
        </Reveal>
      </div>
    </section>
  );
}

const reasons = [
  { title: "Tu hora es tuya", body: "Reservas en línea y te atendemos a la hora acordada, sin colas." },
  { title: "Eliges a tu barbero", body: "Repite con quien ya conoce tu corte o prueba con otro del equipo." },
  { title: "Acabado a navaja", body: "Perfilamos con navaja para que el corte se vea limpio más días." },
  { title: "Productos para casa", body: "Ceras y aceites para mantener el corte; los pides al reservar." },
];

export function WhyUs() {
  return (
    <section aria-labelledby="porque-t" className="border-y border-light-outline bg-light-canvas text-on-light-canvas">
      <div className={pad}>
        <Reveal>
          <SectionHeading title="Por qué venir" tone="light" id="porque-t" />
        </Reveal>
        <RevealGroup as="dl" className="mt-10 grid gap-10 sm:grid-cols-2 lg:grid-cols-4 lg:gap-8">
          {reasons.map((r) => (
            <RevealItem key={r.title} className="border-t-2 border-gold-on-light pt-5">
              <dt className="text-base font-semibold uppercase tracking-[0.12em]">{r.title}</dt>
              <dd className="mt-3 font-body text-body-md text-light-muted">{r.body}</dd>
            </RevealItem>
          ))}
        </RevealGroup>
      </div>
    </section>
  );
}

const steps = [
  { title: "Elige servicio y barbero", body: "Puedes combinar varios servicios, por ejemplo corte y barba." },
  { title: "Elige la hora", body: "Solo ves las horas libres, hasta dos semanas por delante." },
  { title: "Te confirmamos por WhatsApp", body: "Pagas en el local, junto con los productos que hayas pedido." },
];

const whatsappSteps = [
  { title: "Escríbenos por WhatsApp", body: "Dile al asistente qué servicio quieres." },
  { title: "Elige entre horas libres", body: "El asistente te ofrece las horas disponibles y te reserva." },
  { title: "Te lo recordamos", body: "Te avisamos 35 minutos antes; pagas en el local." },
];

/** Tres pasos y, si hay dirección, la tarjeta de ubicación (`#ubicacion`) en la misma franja crema. */
export function HowToBook({ assistant, address, mapsUrl }: { assistant?: string | null; address?: string; mapsUrl?: string }) {
  const list = assistant ? whatsappSteps : steps;
  return (
    <section id="como-reservar" aria-labelledby="como-t" className="scroll-mt-6 bg-light-canvas text-on-light-canvas">
      <div className={pad}>
        <Reveal>
          <SectionHeading title="Cómo reservar" tone="light" id="como-t" />
        </Reveal>
        <div className={`mt-8 grid gap-gutter-lg ${address ? "lg:grid-cols-[3fr_2fr]" : ""}`}>
          <RevealGroup as="ol" className="grid gap-10 md:grid-cols-3 md:gap-8">
            {list.map((step, i) => (
              <RevealItem as="li" key={step.title} className="border-t border-light-outline pt-6">
                <span aria-hidden className="font-heading text-4xl font-bold text-gold-on-light">
                  {i + 1}
                </span>
                <h3 className="mt-4 text-base">{step.title}</h3>
                <p className="mt-2 font-body text-body-md text-light-muted">{step.body}</p>
              </RevealItem>
            ))}
          </RevealGroup>
          {address && (
            <Reveal delay={0.24} className="flex flex-col justify-between gap-gutter-md border-t border-light-outline pt-6">
              <div id="ubicacion" className="flex scroll-mt-24 items-start gap-gutter-md">
                <MapPin aria-hidden className="mt-1 size-6 shrink-0 text-gold-on-light" />
                <div>
                  <h3 className="text-base">Ubicación</h3>
                  <p className="mt-1 font-body text-body-md text-light-muted">{address}</p>
                </div>
              </div>
              {mapsUrl && (
                <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className={arrowBtn("light")}>
                  <ArrowLabel>Ver en el mapa</ArrowLabel>
                </a>
              )}
            </Reveal>
          )}
        </div>
      </div>
    </section>
  );
}

export function Products({ products }: { products: Product[] }) {
  if (products.length === 0) return null;
  return (
    <section id="productos" aria-labelledby="productos-t" className="scroll-mt-6 bg-dark-canvas text-on-dark-canvas">
      <div className={pad}>
        <Reveal>
          <SectionHeading eyebrow="Productos" title="Para llevar a casa" tone="dark" align="center" id="productos-t" />
          <p className="mx-auto mt-4 max-w-md text-center font-body text-body-lg text-dark-muted">
            Lo añades al reservar, te lo tenemos listo y lo pagas en tu cita.
          </p>
        </Reveal>
        <RevealGroup as="ul" className="mt-10 grid grid-cols-2 gap-3 md:grid-cols-[repeat(auto-fit,minmax(12rem,15.5rem))] md:justify-center lg:gap-5">
          {products.map((p) => (
            <RevealItem as="li" key={p.id}>
              <div className="relative grid aspect-square place-items-center overflow-hidden bg-dark-elevated">
                {p.imageUrl ? (
                  <Image src={p.imageUrl} alt="" fill loading="lazy" sizes="(min-width: 1024px) 22vw, 50vw" className="object-cover" />
                ) : (
                  <Package aria-hidden className="size-8 text-dark-muted" />
                )}
              </div>
              <p className="mt-3 text-xs uppercase tracking-[0.12em]">{p.name}</p>
              <p className="mt-1 font-heading text-lg font-bold text-gold tabular-nums">{formatPrice(p.priceCents)}</p>
            </RevealItem>
          ))}
        </RevealGroup>
      </div>
    </section>
  );
}

export interface Testimonial {
  quote: string;
  name: string;
}

/** Solo se muestra con opiniones reales de clientes (ver presentation/content/testimonials.ts). */
export function Testimonials({ items }: { items: readonly Testimonial[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="opiniones-t" className="bg-dark-elevated text-on-dark-elevated">
      <div className={pad}>
        <SectionHeading title="Lo que dicen" tone="dark" id="opiniones-t" />
        <RevealGroup as="ul" className="mt-10 grid gap-8 md:grid-cols-3">
          {items.map((t) => (
            <RevealItem as="li" key={t.name}>
              <figure className="bg-dark-canvas p-8 shadow-lg shadow-black/30">
                <blockquote className="text-lg leading-snug">“{t.quote}”</blockquote>
                <figcaption className="mt-4 text-xs text-dark-muted">{t.name}</figcaption>
              </figure>
            </RevealItem>
          ))}
        </RevealGroup>
      </div>
    </section>
  );
}

export function VisitUs({ weeklyHours }: { weeklyHours: BusinessHours[][] }) {
  return (
    <section id="horario" aria-labelledby="horario-t" className="scroll-mt-6 border-t border-light-outline bg-light-canvas text-on-light-canvas">
      <div className={pad}>
        <Reveal>
          <SectionHeading eyebrow="Visítanos" title="Horario" tone="light" id="horario-t" />
          {/* WeeklyHours también lo usa el panel: se le da el estilo editorial desde aquí. */}
          <div className="mt-10 max-w-xl [&_dd]:mt-0 [&_dl]:space-y-0 [&_dl>div]:mb-0! [&_dl>div]:flex [&_dl>div]:flex-wrap [&_dl>div]:items-baseline [&_dl>div]:justify-between [&_dl>div]:gap-x-6 [&_dl>div]:border-b [&_dl>div]:border-light-outline [&_dl>div]:py-4 [&_dt]:text-sm [&_dt]:font-bold [&_dt]:uppercase [&_dt]:tracking-[0.12em]">
            <WeeklyHours weeklyHours={weeklyHours} light />
          </div>
        </Reveal>
      </div>
    </section>
  );
}

export function ClosingCta({ image, assistant }: { image?: string; assistant?: string | null }) {
  return (
    <section className="relative isolate overflow-hidden bg-dark-canvas text-on-dark-canvas">
      <Image src={image ?? "/images/tijeras.jpg"} alt="" fill sizes="100vw" className="-z-10 object-cover" />
      <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-b from-dark-canvas/90 via-dark-canvas/80 to-dark-canvas/90" />
      <div className={`${container} py-24 text-center`}>
        <Reveal>
          <p className="font-heading text-[clamp(2rem,8vw,5rem)] leading-[0.95] font-bold tracking-[-0.01em] uppercase">¿Toca corte?</p>
          <p className="mx-auto mt-4 max-w-md font-body text-body-lg text-on-dark-canvas">Elige tu hora y te esperamos.</p>
          <div className="mt-8">
            <Magnetic>
              <BookLink assistant={assistant} className={arrowBtn("gold")}>
                <ArrowLabel>Reservar cita</ArrowLabel>
              </BookLink>
            </Magnetic>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
