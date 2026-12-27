import { expect, test } from "vitest";
import { turnDurationMinutes } from "./turn-duration";

test.each([undefined, null])("barbería reserva 45 minutos con duración %s", (duration) => {
  expect(turnDurationMinutes(duration, "BARBERIA")).toBe(45);
});

test("conserva las duraciones largas de barbería y reales de SPA", () => {
  expect(turnDurationMinutes(50, "BARBERIA")).toBe(50);
  expect(turnDurationMinutes(30, "barberia")).toBe(30);
  expect(turnDurationMinutes(45, "barberia")).toBe(45);
  expect(turnDurationMinutes(75, "barberia")).toBe(75);
  expect(turnDurationMinutes(20, "spa")).toBe(20);
  expect(turnDurationMinutes(80, "SPA")).toBe(80);
  expect(turnDurationMinutes(undefined, "spa")).toBe(45);
});
