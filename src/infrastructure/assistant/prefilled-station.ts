import { primaryArea, type Barber, type ServiceArea } from "@/core/entities/catalog";

type Professional = Pick<Barber, "id" | "name" | "areas">;
export type StationIntent = { professional: Professional; area: ServiceArea; areaMismatch: boolean };

/** wa.me envía texto normal; se reconoce por la frase y el nombre del catálogo actual. */
export function prefilledStationIntent(text: string, professionals: readonly Professional[]): StationIntent | null {
  const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").trim();
  const match = /^(?:hola,?\s+)?quiero (cortarme|reservar(?: una cita)?(?: en (?:spa|barberia))?) con (.+?)[.!]?$/u.exec(normalize(text));
  if (!match) return null;
  const professional = professionals.find((person) => normalize(person.name) === match[2].trim());
  if (!professional) return null;
  const area = primaryArea(professional);
  const requestedArea = match[1].includes("en spa") ? "spa" : match[1].includes("en barberia") ? "barberia" : null;
  return { professional, area, areaMismatch: requestedArea !== null && requestedArea !== area };
}
