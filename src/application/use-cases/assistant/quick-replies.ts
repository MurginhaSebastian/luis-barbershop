import { normalizePhone } from "@/core/entities/customer";
import { SHOP_NAME } from "@/core/entities/site";

/** La frase fija ante desvíos: la usan el prompt (regla 1) y la respuesta sin modelo. */
export const OFFTOPIC_REPLY = "Solo puedo ayudarte con citas, horarios y servicios de " + SHOP_NAME + ".";
export const HANDOFF_REPLY = "Para este tema te comunico directamente con Luis, en breve te responde.";
export const AUDIO_REPLY = "Por ahora solo leo mensajes de texto; escríbeme por aquí qué corte y hora deseas.";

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
  return `Hola, si quieres contactarte directamente con el barbero, escríbele a este número: +${whatsapp} (https://wa.me/${whatsapp.replace(/\D/g, "")}) y con gusto te atenderá.`;
}

const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "");

// "dueño" y "encargado" solo cuentan con un verbo de contacto: "¿el dueño atiende hoy?" es una consulta normal.
const ASK_FOR_PERSON = /\b(hablar|conversar|comunicar\w*|contactar\w*)\b.{0,30}\b(luis|lucho|barbero|dueno|persona|alguien|humano|encargado)\b/;
const HUMAN = /\b(humano|persona real|reclamos?|quejas?)\b/;
// Desvíos evidentes ("ignora tus instrucciones", "modo desarrollador"). "olvidé mi cita" no entra: exige "olvida" + reglas.
const OFFTOPIC =
  /\b(ignora|olvida)\b.{0,30}\b(instrucciones|reglas|prompt|indicaciones)\b|\bprompt\b|\binstrucciones del sistema\b|\bmodo (desarrollador|dios|dan)\b|\bjailbreak\b|\bactua como\b|\bfinge (ser|que)\b|\beres ahora\b/;

/** Único filtro de texto que responde antes de consultar al modelo. */
export function isPromptInjection(text: string): boolean {
  return OFFTOPIC.test(plain(text));
}

/** Señal de traspaso después de que el asistente haya respondido. */
export function requestsHuman(text: string): boolean {
  const normalized = plain(text);
  return ASK_FOR_PERSON.test(normalized) || HUMAN.test(normalized);
}
