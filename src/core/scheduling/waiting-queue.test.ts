import { expect, test } from "vitest";
import { allocateProjectedQueue, canAccommodateQueue, projectQueue } from "./waiting-queue";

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
  ])).toEqual(new Map([["a", 165], ["b", 100], ["c", 0], ["spa", 80]]));
});

test("proyecta turnos individuales consecutivos con piso operativo", () => {
  const { projected } = allocateProjectedQueue([{ id: "a", area: "BARBERIA", remainingMinutes: 25, acceptsGeneral: true }], [
    { staffId: "a", area: "BARBERIA", durationMinutes: 15 },
    { staffId: "a", area: "BARBERIA", durationMinutes: 80 },
  ]);
  expect(projected.map(({ offsetMinutes, durationMinutes }) => [offsetMinutes, durationMinutes])).toEqual([[25, 50], [75, 80]]);
});

test("la cola también aplica el mínimo a entradas anteriores", () => {
  expect(projectQueue([{ id: "a", area: "BARBERIA", remainingMinutes: 0, acceptsGeneral: true }],
    [{ staffId: "a", area: "BARBERIA", durationMinutes: 15 }])).toEqual(new Map([["a", 50]]));
});

test("proyecta la duración real de SPA sin aplicar el piso de barbería", () => {
  expect(projectQueue([{ id: "spa", area: "SPA", remainingMinutes: 10, acceptsGeneral: true }], [
    { staffId: "spa", area: "SPA", durationMinutes: 20 },
    { staffId: null, area: "SPA", durationMinutes: 25 },
  ])).toEqual(new Map([["spa", 55]]));
});

test("una espera solo cabe antes del cierre y una cola general distribuye capacidad por área", () => {
  const close = new Date("2026-12-23T02:00:00Z");
  const capacity = new Map([
    ["a", { area: "BARBERIA" as const, projectedStart: new Date("2026-12-23T01:10:00Z"), effectiveCloseTime: close }],
    ["b", { area: "BARBERIA" as const, projectedStart: new Date("2026-12-23T01:11:00Z"), effectiveCloseTime: close }],
    ["spa", { area: "SPA" as const, projectedStart: new Date("2026-12-22T23:00:00Z"), effectiveCloseTime: close }],
  ]);
  expect(canAccommodateQueue(capacity, { staffId: "a", area: "BARBERIA", quantity: 1 }, 20)).toBe(true);
  expect(canAccommodateQueue(capacity, { staffId: "b", area: "BARBERIA", quantity: 1 }, 45)).toBe(false);
  expect(canAccommodateQueue(capacity, { staffId: null, area: "BARBERIA", quantity: 2 }, 45)).toBe(false);
  expect(canAccommodateQueue(capacity, { staffId: "a", area: "BARBERIA", quantity: 1 }, 55)).toBe(false);
  expect(canAccommodateQueue(capacity, { staffId: "spa", area: "SPA", quantity: 6 }, 30)).toBe(true);
});
