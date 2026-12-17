import { connection } from "next/server";
import { Suspense } from "react";
import { getAssistantWhatsApp, getUseCases } from "@/infrastructure/container";
import { BookLink } from "@/presentation/components/landing/book-link";
import { Hero, HeroActions, HeroMedia, HeroPerks } from "@/presentation/components/landing/hero";
import { HeroCorners } from "@/presentation/components/landing/hero-corners";
import { ScrollToHash } from "@/presentation/components/landing/scroll-to-hash";
import { ParaEllas } from "@/presentation/components/landing/para-ellas";
import { About, ClosingCta, HowToBook, Products, Testimonials, VisitUs, WhyUs } from "@/presentation/components/landing/sections";
import { ServiceGallery } from "@/presentation/components/landing/service-gallery";
import { ShopFacts } from "@/presentation/components/landing/shop-facts";
import { ArrowLabel, arrowBtn } from "@/presentation/components/landing/arrow-button";
import { SectionHeading } from "@/presentation/components/landing/section-heading";
import { container } from "@/presentation/components/landing/styles";
import { testimonials } from "@/presentation/content/testimonials";
import { describeOpening } from "@/presentation/lib/hours";
import { jsonLdHtml, shopJsonLd } from "@/presentation/lib/json-ld";
import { mapsHref } from "@/presentation/lib/maps";
import { whatsappLink } from "@/presentation/lib/whatsapp";
import { stationBookingMessage } from "@/core/entities/station";
import { SITE_URL } from "./site-url";
import { getSiteSettings } from "./site-settings";

type HomeParams = PageProps<"/">["searchParams"];

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <main className="landing">
      {/* El armazón estático ya trae la portada; al llegar los ajustes se añade el botón de WhatsApp. */}
      <Hero
        media={
          <Suspense fallback={<HeroMedia />}>
            <HeroMediaWithSettings />
          </Suspense>
        }
        actions={
          <Suspense fallback={<HeroActions />}>
            <HeroActionsWithSettings searchParams={searchParams} />
          </Suspense>
        }
        corners={
          <Suspense fallback={null}>
            <HeroCornersWithSettings />
          </Suspense>
        }
      />
      <Suspense fallback={<HeroPerks />}>
        <HeroPerksWithSettings />
      </Suspense>

      <Suspense fallback={<p className={`${container} min-h-[40rem] bg-dark-canvas py-20 text-dark-muted`}>Cargando servicios…</p>}>
        <CatalogSections />
      </Suspense>

      <Suspense fallback={<ClosingCta />}>
        <ClosingWithSettings />
      </Suspense>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-dark-outline bg-dark-canvas/95 p-3 backdrop-blur md:hidden">
        <Suspense fallback={<BookLink className={barClass}>
            <ArrowLabel>Reservar cita</ArrowLabel>
          </BookLink>}>
          <MobileBookBar searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}

const barClass = `${arrowBtn("gold")} w-full [&>span:first-child]:flex-1 [&>span:first-child]:justify-center`;

async function MobileBookBar({ searchParams }: { searchParams: HomeParams }) {
  const { assistant, text } = await bookingContact(searchParams);
  return (
    <BookLink assistant={assistant} text={text} className={barClass}>
      <ArrowLabel>Reservar cita</ArrowLabel>
    </BookLink>
  );
}

async function HeroMediaWithSettings() {
  const { images } = await getSiteSettings();
  return <HeroMedia image={images.hero} />;
}

async function bookingContact(searchParams: HomeParams) {
  await connection();
  const assistant = getAssistantWhatsApp();
  const params = await searchParams;
  const slug = params.profesional ?? params.barbero;
  const profile = assistant && typeof slug === "string" && /^[a-z0-9-]{1,80}$/.test(slug)
    ? await getUseCases().findActiveStation(slug) : null;
  return { assistant, text: profile ? stationBookingMessage(profile.name, profile.area) : "Hola, quiero reservar una cita" };
}

async function HeroActionsWithSettings({ searchParams }: { searchParams: HomeParams }) {
  const { assistant, text } = await bookingContact(searchParams);
  return <HeroActions assistantHref={assistant ? whatsappLink(assistant, text) : undefined} />;
}

async function HeroCornersWithSettings() {
  const { contact } = await getSiteSettings();
  return (
    <HeroCorners
      address={contact.address}
      whatsappHref={contact.whatsapp ? whatsappLink(contact.whatsapp, getAssistantWhatsApp() ? "Hola, tengo una consulta." : undefined) : undefined}
      socials={[
        { label: "Instagram", href: contact.instagramUrl },
        { label: "Facebook", href: contact.facebookUrl },
        { label: "TikTok", href: contact.tiktokUrl },
      ]}
    />
  );
}

async function HeroPerksWithSettings() {
  return <HeroPerks />;
}

async function ClosingWithSettings() {
  const { images } = await getSiteSettings();
  return <ClosingCta image={images.closing} assistant={getAssistantWhatsApp()} />;
}

async function CatalogSections() {
  const { sections, contact, images } = await getSiteSettings();
  const assistant = getAssistantWhatsApp();
  const { getCatalog } = getUseCases();
  const [{ services, products, weeklyHours }, opening] = await Promise.all([getCatalog.execute(), getCatalog.openingStatus()]);
  const barberia = services.filter((s) => (s.area ?? "barberia") === "barberia");
  const spa = services.filter((s) => s.area === "spa");
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdHtml(shopJsonLd({ url: SITE_URL, contact, services, weeklyHours })) }}
      />
      <ShopFacts
        opening={describeOpening(opening, new Date())}
        isOpen={opening?.open === true}
        showHours={sections.visit}
        address={contact.address}
        mapsUrl={mapsHref(contact)}
        fromCents={services.length ? Math.min(...services.map((s) => s.priceCents)) : null}
      />
      <section id="servicios" aria-labelledby="servicios-t" className="scroll-mt-6 bg-dark-canvas text-on-dark-canvas">
        <div className={`${container} py-section-sm lg:py-section-lg`}>
          <SectionHeading eyebrow="Barbería" title="Servicios" tone="dark" align="center" id="servicios-t" />
          {barberia.length > 0 ? (
            <>
              <p className="mx-auto mt-4 max-w-md text-center font-body text-body-lg text-dark-muted">
                Toca un servicio para reservarlo. Puedes sumar otros en el siguiente paso.
              </p>
              <div className="mt-14">
                <ServiceGallery services={barberia} assistant={assistant} />
              </div>
            </>
          ) : (
            <div className="mt-8 text-center">
              <p className="mx-auto max-w-prose font-body text-body-lg text-dark-muted">
                Estamos actualizando nuestra carta de servicios. Escríbenos y te contamos todo lo que tenemos para ti.
              </p>
              {contact.whatsapp && (
                <a
                  href={whatsappLink(contact.whatsapp, assistant ? "Hola, tengo una consulta." : undefined)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${arrowBtn("dark")} mt-6`}
                >
                  <ArrowLabel>Consúltanos por WhatsApp</ArrowLabel>
                </a>
              )}
            </div>
          )}
        </div>
      </section>
      {sections.paraEllas && (
        <ParaEllas
          services={spa}
          assistant={assistant}
          whatsappHref={contact.whatsapp ? whatsappLink(contact.whatsapp, assistant ? "Hola, tengo una consulta." : undefined) : undefined}
        />
      )}
      {sections.howToBook && <HowToBook assistant={assistant} address={contact.address} mapsUrl={mapsHref(contact)} />}
      {sections.about && <About image={images.about} />}
      {sections.whyUs && <WhyUs />}
      {sections.products && <Products products={products} />}
      <Testimonials items={testimonials} />
      {sections.visit && <VisitUs weeklyHours={weeklyHours} />}
      <ScrollToHash />
    </>
  );
}
