import { SHOP_NAME } from "@/core/entities/site";
import type { Metadata } from "next";
import "./globals.css";
import { Cormorant_Garamond, Great_Vibes, Plus_Jakarta_Sans, Syne } from "next/font/google";
import Image from "next/image";
import Link from "next/link";
import { connection } from "next/server";
import { type CSSProperties, Suspense } from "react";
import { getAssistantWhatsApp, getUseCases } from "@/infrastructure/container";
import { MotionProvider } from "@/presentation/components/motion-provider";
import { ArrowLabel, arrowBtn } from "@/presentation/components/landing/arrow-button";
import { BookLink } from "@/presentation/components/landing/book-link";
import { HomeLink } from "@/presentation/components/landing/home-link";
import { HomeOnly } from "@/presentation/components/landing/home-only";
import { TopBar } from "@/presentation/components/landing/top-bar";
import { describeOpening } from "@/presentation/lib/hours";
import { MobileMenu } from "@/presentation/components/landing/mobile-menu";
import { SiteHeader } from "@/presentation/components/landing/site-header";
import { SiteFooter } from "@/presentation/components/landing/site-footer";
import { container } from "@/presentation/components/landing/styles";
import { WhatsappButton } from "@/presentation/components/landing/whatsapp-button";
import { cn } from "@/presentation/lib/utils";
import { whatsappLink } from "@/presentation/lib/whatsapp";
import { getSiteSettings } from "./site-settings";
import { SITE_URL } from "./site-url";

const sans = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-sans" });
const display = Syne({ subsets: ["latin"], weight: "700", variable: "--font-display" });
// Solo "Para ellas" (bajo el pliegue): sin preload para no competir con el LCP del hero.
const spa = Cormorant_Garamond({ subsets: ["latin"], weight: ["500", "600"], style: ["normal", "italic"], display: "swap", preload: false, variable: "--font-spa-serif" });
const spaScript = Great_Vibes({ subsets: ["latin"], weight: "400", display: "swap", preload: false, variable: "--font-spa-cursive" });

const TITLE = "D'luiss Barber Shop | Barbería en Las Quintanas, Trujillo — Reserva por WhatsApp";
const DESCRIPTION =
  "Fades, diseño de barba, ondulaciones y spa para mujeres en Las Quintanas, Trujillo. Reserva tu hora directo por WhatsApp.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: TITLE, template: `%s · ${SHOP_NAME}` },
  description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION, siteName: SHOP_NAME, locale: "es_PE", type: "website", url: "/" },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className={cn("dark font-sans", sans.variable, display.variable, spa.variable, spaScript.variable)}>
      <body className="flex min-h-dvh flex-col antialiased">
        <MotionProvider>
          {/* Solo la portada: dirección, abierto ahora y redes. El hueco reservado evita el salto al llegar los datos. */}
          <HomeOnly>
            <Suspense fallback={<div aria-hidden className="h-[var(--topbar-h)] bg-obsidian-bar" />}>
              <HomeTopBar />
            </Suspense>
          </HomeOnly>
          {/* Fija: moverse por la portada quedan siempre a mano. */}
          <SiteHeader>
            <div className={`${container} flex h-full items-center justify-between gap-3`}>
              <HomeLink className="inline-flex min-h-11 min-w-0 items-center gap-gutter-sm">
                <Image src="/images/logo.webp" alt={SHOP_NAME} width={64} height={64} sizes="(min-width: 768px) 64px, 56px" preload className="size-14 shrink-0 md:size-16" />
              </HomeLink>
              <nav aria-label="Principal" className="flex flex-1 items-center justify-end gap-1 xl:justify-center">
                <Suspense fallback={null}>
                  <SectionLinks />
                </Suspense>
              </nav>
              <HomeOnly>
                <div className="hidden sm:block">
                  <Suspense fallback={<BookLink className={arrowBtn("dark", "sm")}><ArrowLabel>Reservar</ArrowLabel></BookLink>}>
                    <HeaderBook />
                  </Suspense>
                </div>
              </HomeOnly>
            </div>
          </SiteHeader>
          <div className="flex-1">{children}</div>
          <Suspense fallback={null}>
            <Footer />
          </Suspense>
        </MotionProvider>
      </body>
    </html>
  );
}

async function HomeTopBar() {
  const { contact } = await getSiteSettings();
  const opening = await getUseCases().getCatalog.openingStatus();
  return (
    <TopBar
      address={contact.address}
      opening={describeOpening(opening, new Date())}
      isOpen={opening?.open === true}
      socials={[
        { label: "Instagram", href: contact.instagramUrl },
        { label: "Facebook", href: contact.facebookUrl },
        { label: "TikTok", href: contact.tiktokUrl },
      ]}
    />
  );
}

/** "Reservar" de la cabecera de la portada: al asistente si está activo, si no a la reserva web. */
async function HeaderBook() {
  await connection();
  return (
    <BookLink assistant={getAssistantWhatsApp()} className={arrowBtn("dark", "sm")}>
      <ArrowLabel>Reservar</ArrowLabel>
    </BookLink>
  );
}

/** Solo enlaza a las secciones que el barbero tiene visibles: en fila desde xl, en un menú debajo. */
async function SectionLinks() {
  const { sections, contact } = await getSiteSettings();
  const links = [
    { href: "/#servicios", label: "Servicios", visible: true },
    { href: "/#para-ellas", label: "Para ellas", visible: sections.paraEllas },
    { href: "/#nosotros", label: "Nosotros", visible: sections.about },
    { href: "/#productos", label: "Productos", visible: sections.products },
    { href: "/#como-reservar", label: "Cómo reservar", visible: sections.howToBook },
    { href: "/#ubicacion", label: "Ubicación", visible: sections.howToBook && !!contact.address },
    { href: "/#horario", label: "Horario", visible: sections.visit },
  ];
  const visible = links.filter((l) => l.visible).map(({ href, label }) => ({ href, label }));
  return (
    <>
      {visible.map((l, i) => (
        <Link
          key={l.href}
          href={l.href}
          data-nav-item
          style={{ "--i": i } as CSSProperties}
          className="hidden min-h-11 items-center px-3 font-label text-label-lg text-on-dark-canvas transition-colors duration-150 hover:text-gold focus-visible:outline-2 focus-visible:outline-gold xl:inline-flex"
        >
          {l.label}
        </Link>
      ))}
      <MobileMenu links={visible} />
    </>
  );
}

async function Footer() {
  const { contact } = await getSiteSettings();
  const assistant = getAssistantWhatsApp();
  // Con el asistente activo, las reservas van a él: el contacto de Luis es solo para consultas.
  const whatsappHref = contact.whatsapp && whatsappLink(contact.whatsapp, assistant ? "Hola, tengo una consulta." : undefined);
  return (
    <>
      <SiteFooter
        whatsappHref={whatsappHref}
        assistant={assistant}
        address={contact.address}
        mapsUrl={contact.mapsUrl}
        complaintsUrl={contact.complaintsUrl}
        socials={[
          { label: "Instagram", href: contact.instagramUrl },
          { label: "Facebook", href: contact.facebookUrl },
          { label: "TikTok", href: contact.tiktokUrl },
        ]}
      />
      {whatsappHref && <WhatsappButton href={whatsappHref} />}
    </>
  );
}
