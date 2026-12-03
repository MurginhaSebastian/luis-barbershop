import { container } from "./styles";

const link =
  "inline-flex min-h-11 min-w-11 items-center text-[11px] font-semibold uppercase tracking-[0.12em] text-on-dark-canvas transition-colors duration-150 hover:text-gold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold";

/** Esquinas inferiores del hero (desde `sm`): dirección a la izquierda y redes a la derecha. Sin dirección, el WhatsApp de contacto. */
export function HeroCorners({
  address,
  whatsappHref,
  socials,
}: {
  address?: string;
  whatsappHref?: string;
  socials: { label: string; href?: string }[];
}) {
  const links = socials.filter((s) => s.href);
  if (!address && !whatsappHref && links.length === 0) return null;
  return (
    <div className={`${container} hidden h-16 items-center justify-between gap-6 sm:flex`}>
      {address ? (
        <p className="max-w-[calc(50%-5rem)] text-[11px] font-semibold uppercase leading-snug tracking-[0.12em] text-on-dark-canvas">{address}</p>
      ) : whatsappHref ? (
        <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className={link}>
          WhatsApp
        </a>
      ) : (
        <span />
      )}
      {links.length > 0 && (
        <ul className="flex items-center gap-4">
          {links.map((s) => (
            <li key={s.label}>
              <a href={s.href} target="_blank" rel="noopener noreferrer" className={link}>
                {s.label}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
