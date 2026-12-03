"use client";

import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "@/presentation/lib/utils";

/**
 * Cabecera fija. En la portada es transparente mientras el hero (`[data-hero]`) se ve y pasa a sólida al salir de
 * él; en el resto de rutas, y si no hay hero, es siempre sólida. Sin JavaScript queda transparente en la portada.
 */
export function SiteHeader({ children }: { children: ReactNode }) {
  const home = usePathname() === "/";
  const ref = useRef<HTMLElement>(null);
  const [overHero, setOverHero] = useState(home);

  useEffect(() => {
    const hero = home ? document.querySelector("[data-hero]") : null;
    if (!hero) return; // sin hero la cabecera queda como estaba: sólida salvo en la portada
    const observer = new IntersectionObserver(([entry]) => setOverHero(entry.isIntersecting), {
      rootMargin: `-${ref.current?.offsetHeight ?? 0}px 0px 0px 0px`,
    });
    observer.observe(hero);
    return () => observer.disconnect();
  }, [home]);

  return (
    <header
      ref={ref}
      data-home={home ? "" : undefined}
      className={cn(
        "sticky top-0 z-30 h-[var(--header-h)] border-b text-on-dark-canvas transition-colors duration-300 motion-reduce:transition-none",
        home && overHero ? "border-transparent bg-transparent" : "border-dark-outline bg-dark-canvas",
      )}
    >
      {children}
    </header>
  );
}
