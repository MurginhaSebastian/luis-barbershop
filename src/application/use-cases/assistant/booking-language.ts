import { CONSULTATION_CUT_ID, type Service } from "@/core/entities/catalog";

const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

const STYLE_ALIASES = [
  { catalog: /\b(fade|desvanecido|degradado)\b/, request: /\b(fade|desvanecido|degradado|taper)\b/ },
  { catalog: /\b(clasico|corte)\b/, request: /\b(buzz cut|ondulado|clasico)\b/ },
];

/** Busca la variante en el catálogo activo; conserva literalmente la preferencia del cliente. */
export function resolveBarberStyle(text: string, catalog: readonly Service[]): { service: Service; notes: string } | { choices: Service[] } | null {
  const plain = normalize(text);
  const active = catalog.filter((service) => service.active && (service.area ?? "barberia") === "barberia" && service.id !== CONSULTATION_CUT_ID);
  const basic = (pattern: RegExp) => active.filter((service) => pattern.test(normalize(service.name)))
    .sort((a, b) => a.durationMinutes - b.durationMinutes || a.name.length - b.name.length)[0];
  if (/^(?:(?:quiero|un|una|solo|deseo|necesito)\s+)*corte(?:\s+de\s+(?:barberia|caballero|hombre))?[.!?\s]*$/.test(plain)) {
    const choices = [basic(/^(?:corte(?: clasico)?|clasico)$/), basic(/\b(fade|desvanecido|degradado)\b/)].filter((service): service is Service => Boolean(service));
    return { choices: [...new Map(choices.map((service) => [service.id, service])).values()] };
  }
  const literal = active.filter((service) => normalize(service.name).length > 5 && plain.includes(normalize(service.name)))
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (literal) return { service: literal, notes: text.trim() };
  for (const alias of STYLE_ALIASES) {
    if (!alias.request.test(plain)) continue;
    const service = basic(alias.catalog);
    if (service) return { service, notes: text.trim() };
  }
  return null;
}

export function cleanCapturedCustomerName(text: string): string {
  return text.trim().replace(/^(?:(?:a\s+)?nombre\s+de\s+|(?:me\s+llamo|soy)\s+|de\s+(?!la\s|las\s|los\s|del\s))+/iu, "").replace(/\s+/g, " ").trim();
}
