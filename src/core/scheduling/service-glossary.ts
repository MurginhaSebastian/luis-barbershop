import type { ServiceArea } from "../entities/catalog";

export interface ServiceConcept {
  id: string;
  area: ServiceArea;
  request: RegExp;
  catalog: RegExp;
  hint: string;
}

/** Términos de clientes; las coincidencias concretas y sus precios salen del catálogo activo. */
export const SERVICE_GLOSSARY: readonly ServiceConcept[] = [
  { id: "fade", area: "barberia", request: /\b(fade|desvanecido|degradado|taper)\b/, catalog: /^(?:corte )?(?:fade|desvanecido|degradado)(?: (?:bajo|medio|alto|low|mid|high))?$/, hint: "desvanecido, degradado, taper: fade de barbería" },
  { id: "basic", area: "barberia", request: /\b(clasico|corte normal|recorte|rebajar|bajar (?:el )?pelo|recortar (?:el )?pelo|cortito|un corte nomas|buzz cut)\b/, catalog: /^(?:corte(?: clasico)?|clasico|corte normal)$/, hint: "corte normal, recorte, rebajar el pelo, cortito: corte base" },
  { id: "machine", area: "barberia", request: /\b(rapar|al cero|pasar la maquina)\b/, catalog: /\b(rapado|maquina|cero|clasico)\b/, hint: "rapar, al cero, pasar la máquina: corte con máquina o corte más próximo" },
  { id: "beard", area: "barberia", request: /\b(?:perfil\w*|arregl\w*|recort\w*)\s+(?:la\s+)?barba\b|\bbarba\b/, catalog: /^(?:perfilado(?: de)?|arreglo(?: de)?|recorte(?: de)?)?\s*(?:la )?barba$/, hint: "perfilar, arreglar o recortar barba: servicio de barba" },
  { id: "waves", area: "spa", request: /\b(ondas|rulos|permanente|ondulaciones|ondulado)\b/, catalog: /\b(ondas|rulos|permanente|ondulaciones|ondulado)\b/, hint: "ondas, rulos, permanente: ondulaciones; con un corte, el ondulado es una nota" },
  { id: "straighten", area: "spa", request: /\b(alisar|planchita|laceado|planchado)\b/, catalog: /\b(laceado|planchado|alisado)\b/, hint: "alisar, planchita: laceado o planchado" },
  { id: "nails", area: "spa", request: /\b(unas|manicure|pedicure)\b/, catalog: /\b(manicure|pedicure|unas)\b/, hint: "uñas: manicure o pedicure" },
  { id: "color", area: "spa", request: /\b(rayitos|platinado|decolorado|mechas|tinte)\b/, catalog: /\b(mechas|tinte|decoloracion|platinado)\b/, hint: "rayitos, platinado, decolorado: mechas o tinte" },
];

export const glossaryPrompt = () => SERVICE_GLOSSARY.map(({ hint }) => hint).join("; ");
