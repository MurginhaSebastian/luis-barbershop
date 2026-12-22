import { expect, test } from "vitest";
import { estimatedWaitingMinutes, projectQueue } from "./waiting-queue";

test("la cola se suma al tiempo restante y la presión general va a la siguiente silla disponible del área", () => {
  const chairs = [
    { id: "a", area: "BARBERIA", remainingMinutes: 15, acceptsGeneral: true },
    { id: "b", area: "BARBERIA", remainingMinutes: 0, acceptsGeneral: true },
    { id: "c", area: "BARBERIA", remainingMinutes: 0, acceptsGeneral: false },
    { id: "spa", area: "SPA", remainingMinutes: 0, acceptsGeneral: true },
  ] as const;
  expect(projectQueue(chairs, [
    ...Array.from({ length: 3 }, () => ({ staffId: "a", area: "BARBERIA", durationMinutes: 45 }) as const),
    { staffId: null, area: "BARBERIA", durationMinutes: 45 },
    { staffId: null, area: "BARBERIA", durationMinutes: 45 },
    { staffId: null, area: "SPA", durationMinutes: 80 },
  ])).toEqual(new Map([["a", 150], ["b", 90], ["c", 0], ["spa", 80]]));
});

test("el servicio pendiente usa la duración base disponible en el área", () => {
  expect(estimatedWaitingMinutes([{ durationMinutes: 50 }, { durationMinutes: 45 }, { durationMinutes: 80 }])).toBe(45);
  expect(estimatedWaitingMinutes([{ durationMinutes: 70 }])).toBe(45);
  expect(estimatedWaitingMinutes([])).toBe(45);
  expect(estimatedWaitingMinutes([{ name: "Clásico", durationMinutes: 45 }, { name: "Cejas", durationMinutes: 15 }, { name: "Fade", durationMinutes: 50 }])).toBe(45);
});

 test("la cola tambi�n aplica el m�nimo a entradas anteriores", () => {
  expect(projectQueue([{ id: "a", area: "BARBERIA", remainingMinutes: 0, acceptsGeneral: true }],
    [{ staffId: "a", area: "BARBERIA", durationMinutes: 15 }])).toEqual(new Map([["a", 45]]));
});
