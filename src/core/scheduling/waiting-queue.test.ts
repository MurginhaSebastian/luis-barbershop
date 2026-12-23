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
  ])).toEqual(new Map([["a", 150], ["b", 90], ["c", 0], ["spa", 80]]));
});

test("proyecta turnos individuales consecutivos con piso operativo", () => {
  const { projected } = allocateProjectedQueue([{ id: "a", area: "BARBERIA", remainingMinutes: 25, acceptsGeneral: true }], [
    { staffId: "a", area: "BARBERIA", durationMinutes: 15 },
    { staffId: "a", area: "BARBERIA", durationMinutes: 80 },
  ]);
  expect(projected.map(({ offsetMinutes, durationMinutes }) => [offsetMinutes, durationMinutes])).toEqual([[25, 45], [70, 80]]);
});

test("la cola también aplica el mínimo a entradas anteriores", () => {
  expect(projectQueue([{ id: "a", area: "BARBERIA", remainingMinutes: 0, acceptsGeneral: true }],
    [{ staffId: "a", area: "BARBERIA", durationMinutes: 15 }])).toEqual(new Map([["a", 45]]));
});

test("una espera solo cabe antes del cierre y una cola general distribuye capacidad por área", () => {
  const close = new Date("2026-12-23T02:00:00Z");
  const capacity = new Map([
    ["a", { area: "BARBERIA" as const, projectedStart: new Date("2026-12-23T01:15:00Z"), effectiveCloseTime: close }],
    ["b", { area: "BARBERIA" as const, projectedStart: new Date("2026-12-23T01:16:00Z"), effectiveCloseTime: close }],
    ["spa", { area: "SPA" as const, projectedStart: new Date("2026-12-22T23:00:00Z"), effectiveCloseTime: close }],
  ]);
  expect(canAccommodateQueue(capacity, { staffId: "a", area: "BARBERIA", quantity: 1 }, 20)).toBe(true);
  expect(canAccommodateQueue(capacity, { staffId: "b", area: "BARBERIA", quantity: 1 }, 45)).toBe(false);
  expect(canAccommodateQueue(capacity, { staffId: null, area: "BARBERIA", quantity: 2 }, 45)).toBe(false);
  expect(canAccommodateQueue(capacity, { staffId: "a", area: "BARBERIA", quantity: 1 }, 50)).toBe(false);
});
