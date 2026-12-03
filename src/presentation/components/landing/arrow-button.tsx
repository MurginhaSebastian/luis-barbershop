import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";

const base =
  "group inline-flex h-12 cursor-pointer items-stretch border text-xs font-semibold uppercase tracking-[0.12em] transition-colors duration-300 active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-[3px]";

// Contraste (hex de globals.css): gold/on-gold 9:1; gold sobre #111 9:1; on-dark sobre #111 17:1; #111 sobre crema 17:1.
const tones = {
  gold: "border-gold bg-gold text-on-gold hover:bg-transparent hover:text-gold focus-visible:outline-gold",
  dark: "border-on-dark-canvas/60 text-on-dark-canvas hover:border-gold hover:bg-gold hover:text-on-gold focus-visible:outline-gold",
  light:
    "border-on-light-canvas text-on-light-canvas hover:bg-on-light-canvas hover:text-light-canvas focus-visible:outline-gold-on-light",
};

/** Clases del botón con caja de flecha; se usa dentro de `BookLink` o `<a>` junto a `<ArrowLabel>`. */
export function arrowBtn(tone: keyof typeof tones, size: "md" | "sm" = "md") {
  return `${base} ${tones[tone]}${size === "sm" ? " [&>span:first-child]:px-4" : ""}`;
}

export function ArrowLabel({ children }: { children: ReactNode }) {
  return (
    <>
      <span className="flex items-center px-6 sm:px-8">{children}</span>
      <span className="flex w-12 items-center justify-center border-l border-current">
        <ArrowUpRight
          aria-hidden
          size={18}
          className="transition-transform duration-300 group-hover:rotate-45 group-focus-visible:rotate-45 motion-reduce:transition-none"
        />
      </span>
    </>
  );
}

/** Enlace "Reservar ↗": subrayado de 1 px que crece en hover y foco, y flecha que gira 45°. */
export const arrowLink =
  "group inline-flex min-h-12 items-center gap-1.5 bg-gradient-to-r from-current to-current bg-[length:0%_1px] bg-[position:0_calc(50%+0.8em)] bg-no-repeat text-xs font-semibold uppercase tracking-[0.12em] transition-[background-size] duration-300 hover:bg-[length:100%_1px] focus-visible:bg-[length:100%_1px] focus-visible:outline-2 focus-visible:outline-offset-[3px] motion-reduce:transition-none"; // el color del foco lo pone quien lo usa

export function ArrowLinkIcon() {
  return (
    <ArrowUpRight
      aria-hidden
      size={16}
      className="transition-transform duration-300 group-hover:rotate-45 group-focus-visible:rotate-45 motion-reduce:transition-none"
    />
  );
}
