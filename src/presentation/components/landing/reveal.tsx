"use client";

import { m, useMotionValue, useReducedMotion, useScroll, useSpring, useTransform } from "motion/react";
import { type ReactNode, useRef, useState, useSyncExternalStore } from "react";

/** Entrada suave al hacer scroll (solo opacity y transform). Nunca en el hero: no retrasa el LCP. */
export function Reveal({ children, className, delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  return (
    <m.div
      className={className}
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: "some" }}
      transition={{ duration: 0.5, ease: "easeOut", delay }}
    >
      {children}
    </m.div>
  );
}

const EASE = [0.25, 1, 0.5, 1] as const;
const item = { hidden: { opacity: 0, y: 40 }, visible: { opacity: 1, y: 0, transition: { duration: 0.8, ease: EASE } } };

/** Aparición escalonada: los `RevealItem` hijos entran de uno en uno, una sola vez, al llegar al 88 % del viewport. */
export function RevealGroup({ children, className, as = "div" }: { children: ReactNode; className?: string; as?: "div" | "ul" | "ol" | "dl" }) {
  const Tag = m[as];
  return (
    <Tag
      className={className}
      initial="hidden"
      whileInView="visible"
      viewport={{ once: true, margin: "0px 0px -12% 0px" }}
      variants={{ hidden: {}, visible: { transition: { staggerChildren: 0.08 } } }}
    >
      {children}
    </Tag>
  );
}

export function RevealItem({ children, className, as = "div" }: { children: ReactNode; className?: string; as?: "div" | "li" }) {
  const Tag = m[as];
  const [focused, setFocused] = useState(false);
  // Con el teclado el elemento puede quedar en el 12 % que aún no dispara el grupo: al recibir el foco se muestra.
  return (
    <Tag className={className} variants={item} animate={focused ? "visible" : undefined} onFocusCapture={() => setFocused(true)}>
      {children}
    </Tag>
  );
}

function useMedia(query: string) {
  return useSyncExternalStore(
    (notify) => {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", notify);
      return () => mql.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Desplaza el contenido hasta un 12 % × `factor` hacia arriba mientras se hace scroll. Quieto bajo 1024 px o con movimiento reducido. */
export function Parallax({ children, className, factor = 1 }: { children: ReactNode; className?: string; factor?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const wide = useMedia("(min-width: 1024px)");
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "end start"] });
  const progress = useSpring(scrollYProgress, { stiffness: 100, damping: 30 });
  const y = useTransform(progress, [0, 1], ["0%", `${-12 * factor}%`]);
  return (
    <m.div ref={ref} className={className} style={wide && !reduced ? { y } : undefined}>
      {children}
    </m.div>
  );
}

/** El elemento se acerca al puntero (máx. 10 px) y vuelve al salir. Solo con ratón y sin movimiento reducido. */
export function Magnetic({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion();
  const fine = useMedia("(hover: hover) and (pointer: fine)");
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const sx = useSpring(x, { stiffness: 150, damping: 15 });
  const sy = useSpring(y, { stiffness: 150, damping: 15 });
  const active = fine && !reduced;
  const clamp = (v: number) => Math.max(-10, Math.min(10, v * 0.25));
  return (
    <m.span
      ref={ref}
      className="inline-block"
      style={active ? { x: sx, y: sy } : undefined}
      onPointerMove={(e) => {
        const r = ref.current?.getBoundingClientRect();
        if (!active || !r) return;
        x.set(clamp(e.clientX - (r.left + r.width / 2)));
        y.set(clamp(e.clientY - (r.top + r.height / 2)));
      }}
      onPointerLeave={() => {
        x.set(0);
        y.set(0);
      }}
    >
      {children}
    </m.span>
  );
}
