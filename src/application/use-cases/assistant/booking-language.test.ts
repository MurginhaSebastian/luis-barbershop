import { expect, test } from "vitest";
import type { Service } from "@/core/entities/catalog";
import { cleanCapturedCustomerName, resolveBarberStyle } from "./booking-language";

const catalog: Service[] = [
  { id: "classic", name: "Corte clásico", durationMinutes: 50, priceCents: 2500, active: true },
  { id: "fade", name: "Fade", durationMinutes: 50, priceCents: 3000, active: true },
  { id: "combo", name: "Diseño con Fade", durationMinutes: 80, priceCents: 4500, active: true },
  { id: "spa", name: "Fade SPA", durationMinutes: 20, priceCents: 2000, active: true, area: "spa" },
];

test.each(["Buzz cut con taper fade", "Fade, pero quisiera ondulado", "low fade", "desvanecido"])("mapea %s a un servicio activo sin perder la nota", (message) => {
  expect(resolveBarberStyle(message, catalog)).toEqual({ service: catalog[1], notes: message });
});

test("conserva el servicio combinado exacto y pregunta por un corte genérico", () => {
  expect(resolveBarberStyle("Quiero Diseño con Fade", catalog)).toEqual({ service: catalog[2], notes: "Quiero Diseño con Fade" });
  expect(resolveBarberStyle("Corte de barbería", catalog)).toEqual({ choices: [catalog[0], catalog[1]] });
});

test("limpia prefijos accidentales de un nombre", () => {
  expect(cleanCapturedCustomerName("Nombre de Diego")).toBe("Diego");
  expect(cleanCapturedCustomerName("De Gabriel")).toBe("Gabriel");
  expect(cleanCapturedCustomerName("De la Cruz")).toBe("De la Cruz");
});

test("el degradado sin barba no asciende al combinado aunque Fade esté ausente", () => {
  const combo = { ...catalog[2], name: "Degradado + Barba" };
  const available = [catalog[0], combo, catalog[3]];
  expect(resolveBarberStyle("Un taper mañana", available)).toEqual({ choices: [catalog[0], combo], reason: "missing-fade" });
  expect(resolveBarberStyle("Degradado con barba", available)).toEqual({ service: combo, notes: "Degradado con barba" });
});

test("reconoce el perfilado de barba corto sin confundirlo con SPA", () => {
  const beard = { ...catalog[0], id: "barba", name: "Perfilado de barba", durationMinutes: 15 };
  expect(resolveBarberStyle("Perfílame la barba mañana", [...catalog, beard])).toEqual({ service: beard, notes: "Perfílame la barba mañana" });
});
