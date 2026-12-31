"use client";

import { Armchair, CalendarDays, Clock, ExternalLink, Globe, KeyRound, LogOut, MessageSquare, Package, Scissors, Wallet, Banknote } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { SHOP_NAME } from "@/core/entities/site";
import type { StaffRole } from "@/core/entities/staff-access";
import { cn } from "@/presentation/lib/utils";

const SECTIONS = [
  { href: "/panel", label: "Agenda", Icon: CalendarDays },
  { href: "/panel/chats", label: "Chats", Icon: MessageSquare },
  { href: "/panel/servicios", label: "Servicios", Icon: Scissors },
  { href: "/panel/productos", label: "Productos", Icon: Package },
  { href: "/panel/equipo", label: "Equipo y Accesos", Icon: KeyRound },
  { href: "/panel/pagos", label: "Pagos y equipo", Icon: Wallet },
  { href: "/panel/caja", label: "Caja", Icon: Banknote },
  { href: "/panel/horario", label: "Horarios", Icon: Clock },
  { href: "/panel/web", label: "Web", Icon: Globe },
];

const item =
  "flex min-h-11 shrink-0 items-center gap-gutter-sm rounded-sm border-l-2 px-3 font-label text-label-lg transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold";

/**
 * Cascarón del panel: barra lateral negra (en el móvil, una franja con las secciones deslizables) y contenido en crema.
 * Solo navegación: cada página y acción del panel comprueba la sesión por su cuenta. La entrada no lleva cascarón.
 */
export function PanelShell({ role, logout, children }: { role?: StaffRole; logout: () => Promise<void>; children: ReactNode }) {
  const pathname = usePathname();
  const current = useRef<HTMLAnchorElement>(null);
  const nav = useRef<HTMLElement>(null);
  // En el móvil las secciones se deslizan: la actual debe quedar a la vista.
  useEffect(() => {
    const menu = nav.current;
    const link = current.current;
    if (!menu || !link || menu.scrollWidth <= menu.clientWidth) return;
    const menuRect = menu.getBoundingClientRect();
    const linkRect = link.getBoundingClientRect();
    menu.scrollLeft += linkRect.left + linkRect.width / 2 - menuRect.left - menuRect.width / 2;
  }, [pathname]);

  if (pathname === "/panel/entrar") return children;
  const sections = role === "OWNER" ? SECTIONS : role === "STAFF" ? [{ href: "/panel/mi-silla", label: "Estación", Icon: Armchair }, { href: "/panel/mi-calendario", label: "Calendario", Icon: CalendarDays }] : [];
  return (
    <div data-panel-shell className="panel-light flex min-h-dvh flex-col bg-light-canvas text-on-light-canvas lg:flex-row">
      <aside className="flex shrink-0 flex-col border-b border-dark-outline bg-dark-canvas text-on-dark-canvas lg:sticky lg:top-0 lg:h-dvh lg:w-56 lg:border-r lg:border-b-0">
        <div className="flex items-center gap-gutter-sm px-4 py-3 lg:border-b lg:border-dark-outline lg:py-5">
          <Image src="/images/logo-sello.webp" alt="" width={36} height={36} sizes="36px" className="size-9 shrink-0 rounded-sm" />
          <p className="flex min-w-0 flex-col leading-tight">
            <span className="truncate font-headline text-title-md lg:whitespace-normal">{SHOP_NAME}</span>
            <span className="font-eyebrow text-label-sm text-gold uppercase">Panel</span>
          </p>
        </div>
        <nav ref={nav} aria-label="Secciones del panel" className="flex min-w-0 gap-1 overflow-x-auto overscroll-x-contain px-3 pb-2 lg:flex-1 lg:flex-col lg:overflow-visible lg:py-4">
          {sections.map(({ href, label, Icon }) => {
            const active = pathname === href || (href === "/panel" && pathname === "/panel/reservar") || (href === "/panel/equipo" && pathname === "/panel/barberos");
            return (
              <Link
                key={href}
                ref={active ? current : undefined}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(item, active ? "border-gold bg-dark-elevated text-gold" : "border-transparent text-dark-muted hover:bg-dark-elevated hover:text-on-dark-canvas")}
              >
                <Icon aria-hidden className="size-4.5 shrink-0" />
                {label}
              </Link>
            );
          })}
          <div className="flex shrink-0 gap-1 max-lg:ml-auto lg:mt-auto lg:flex-col lg:border-t lg:border-dark-outline lg:pt-3">
            <Link href="/" className={cn(item, "border-transparent text-on-dark-canvas hover:text-gold lg:border lg:border-dark-outline lg:hover:border-gold")}>
              <ExternalLink aria-hidden className="size-4.5 shrink-0" />
              Ir a la portada
            </Link>
            <form action={logout} className="flex">
              <button type="submit" className={cn(item, "w-full cursor-pointer border-transparent text-dark-muted hover:bg-dark-elevated hover:text-gold")}>
                <LogOut aria-hidden className="size-4.5 shrink-0" />
                Cerrar sesión
              </button>
            </form>
          </div>
        </nav>
      </aside>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
