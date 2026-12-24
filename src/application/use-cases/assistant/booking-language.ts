import { CONSULTATION_CUT_ID, type Service } from "@/core/entities/catalog";
import { SERVICE_GLOSSARY } from "@/core/scheduling/service-glossary";

const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

export type ServiceResolution = { service: Service; notes: string } | { choices: Service[]; reason?: "ambiguous" | "missing-fade" };

/** Los conceptos solo seleccionan servicios existentes, activos y del área correspondiente. */
export function resolveBarberStyle(text: string, catalog: readonly Service[]): ServiceResolution | null {
  const plain = normalize(text);
  const active = catalog.filter((service) => service.active && service.id !== CONSULTATION_CUT_ID);
  const barber = active.filter((service) => (service.area ?? "barberia") === "barberia");
  const conceptMatches = (id: string) => {
    const concept = SERVICE_GLOSSARY.find((item) => item.id === id)!;
    return active.filter((service) => (service.area ?? "barberia") === concept.area && concept.catalog.test(normalize(service.name)));
  };
  const base = () => [...conceptMatches("basic"), ...conceptMatches("fade")];
  if (/^(?:(?:quiero|un|una|solo|deseo|necesito)\s+)*corte(?:\s+de\s+(?:barberia|caballero|hombre))?[.!?\s]*$/.test(plain)) return { choices: base() };
  if (/\b(?:acicalada|arregladita|ponerme guapo)\b/.test(plain)) return { choices: base().slice(0, 2), reason: "ambiguous" };
  const literal = active.filter((service) => normalize(service.name).length > 3 && new RegExp(`(?:^|[^\\p{L}])${normalize(service.name).replace(/[.*+?^\${}()|[\]\\]/g, "\\$&")}(?:$|[^\\p{L}])`, "u").test(plain));
  // Una mención completa de un nombre compuesto es una elección explícita, no un ascenso implícito.
  const exact = literal.filter((service) => !literal.some((other) => other.id !== service.id && normalize(other.name).includes(normalize(service.name)) && (other.area ?? "barberia") === (service.area ?? "barberia")));
  if (exact.length === 1) return { service: exact[0], notes: text.trim() };
  if (exact.length > 1) return { choices: exact, reason: "ambiguous" };
  for (const concept of SERVICE_GLOSSARY) {
    if (!concept.request.test(plain)) continue;
    let matches = conceptMatches(concept.id);
    if (concept.id === "fade" && /\bbarba\b/.test(plain)) {
      const combo = barber.filter((service) => /\b(fade|desvanecido|degradado)\b/.test(normalize(service.name)) && /\bbarba\b/.test(normalize(service.name)));
      if (combo.length) matches = combo;
    }
    if (concept.id === "fade" && !matches.length) return { choices: [...conceptMatches("basic"), ...barber.filter((service) => /\b(fade|desvanecido|degradado)\b/.test(normalize(service.name)) && /\bbarba\b/.test(normalize(service.name)))], reason: "missing-fade" };
    if (matches.length === 1) return { service: matches[0], notes: text.trim() };
    if (matches.length > 1) return { choices: matches.slice(0, 2), reason: "ambiguous" };
  }
  return null;
}

export function cleanCapturedCustomerName(text: string): string {
  return text.trim().replace(/^(?:(?:a\s+)?nombre\s+de\s+|(?:me\s+llamo|soy)\s+|de\s+(?!la\s|las\s|los\s|del\s))+/iu, "").replace(/\s+/g, " ").trim();
}
