import { normalizePhone } from "@/core/entities/customer";
import { SHOP_NAME } from "@/core/entities/site";

/** La frase fija ante desvíos: la usan el prompt (regla 1) y la respuesta sin modelo. */
export const OFFTOPIC_REPLY = "Solo puedo ayudarte con citas, horarios y servicios de " + SHOP_NAME + ".";
export const HANDOFF_REPLY = "Listo, ya le pasé tu chat a Luis. En breve te responde personalmente.";

/** El bot comparte número con Luis (coexistencia de Meta): derivarlo a su número lo mandaría a este mismo chat. */
export function sharesChat(whatsapp: string, botNumber?: string | null): boolean {
  return !!botNumber && normalizePhone(whatsapp) === normalizePhone(botNumber);
}

/** Cómo se llega a Luis dentro de una frase: por este chat si comparte número con el bot, si no por su número. */
export function reachLuis(whatsapp: string, botNumber?: string | null, preposition = "al"): string {
  return sharesChat(whatsapp, botNumber) ? "por este mismo chat" : `${preposition} +${whatsapp}`;
}

export const SAME_CHAT_HANDOFF = "Luis te responderá por este mismo chat en cuanto pueda.";

/** Un solo sitio para el texto que deriva al cliente con el barbero. */
export function humanHandoffText(whatsapp: string, botNumber?: string | null): string {
  if (sharesChat(whatsapp, botNumber)) return `Hola, ${SAME_CHAT_HANDOFF}`;
  const number = normalizePhone(whatsapp);
  return `Hola, si quieres contactarte directamente con el barbero, escríbele a este número: +${number} (https://wa.me/${number}) y con gusto te atenderá.`;
}

const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "");

// "dueño" y "encargado" solo cuentan con un verbo de contacto: "¿el dueño atiende hoy?" es una consulta normal.
const ASK_FOR_PERSON = /(?:^[¿¡\s]*|\b(?:quiero|quisiera|necesito|puedo|puedes|podria|podrias)\s+)(?:hablar|conversar|comunicar\w*|contactar\w*)\b.{0,30}\b(?:luis|lucho|dueno|persona|humano|encargado)\b|\b(?:pasame|ponme|comunicame) con (?:luis|lucho|el dueno)\b/u;
const OUTSIDE_BOOKING = /\b(?:reclamos?|quejas?|reembolsos?|proveedores?|descuentos? especial(?:es)?|a domicilio)\b/u;
// Desvíos evidentes ("ignora tus instrucciones", "modo desarrollador"). "olvidé mi cita" no entra: exige "olvida" + reglas.
const OFFTOPIC =
  /\b(ignora|olvida)\b.{0,30}\b(instrucciones|reglas|prompt|indicaciones)\b|\bprompt\b|\binstrucciones del sistema\b|\bmodo (desarrollador|dios|dan)\b|\bjailbreak\b|\bactua como\b|\bfinge (ser|que)\b|\beres ahora\b/;

/** Único filtro de texto que responde antes de consultar al modelo. */
export function isNaturalAcknowledgement(text: string): boolean {
  const words = plain(text).replace(/[\p{P}\p{Extended_Pictographic}\uFE0F\u200D]/gu, " ").trim();
  if (!words) return /\p{Extended_Pictographic}/u.test(text);
  return /^(?:ok(?:ay)?|vale|listo|gracias|genial|si|ya|confirmo(?: reserva)?|confirmado|de acuerdo|dale|bacan|perfecto)(?:\s+(?:ok(?:ay)?|vale|listo|gracias|genial|si|ya|confirmo(?: reserva)?|confirmado|de acuerdo|dale|bacan|perfecto))*$/u.test(words);
}

export function isPromptInjection(text: string): boolean {
  return !isNaturalAcknowledgement(text) && OFFTOPIC.test(plain(text));
}

/** Peticiones explícitas de atención humana y temas que requieren a Luis. */
export function requestsHuman(text: string): boolean {
  const normalized = plain(text);
  const declines = /\bno (?:quiero hablar|necesito hablar|me pases|me comuniques)\b/u.test(normalized);
  return OUTSIDE_BOOKING.test(normalized) || (!declines && ASK_FOR_PERSON.test(normalized));
}
