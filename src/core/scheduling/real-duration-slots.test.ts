import { expect, test } from "vitest";
import { availableSlots, shopInstant } from "./availability";
import { turnDurationMinutes } from "./turn-duration";
import { TimeSlot } from "../entities/time-slot";

test("las duraciones de catálogo son reales incluso para complementos", () => {
  expect(turnDurationMinutes(15, "BARBERIA")).toBe(15);
  expect(turnDurationMinutes(50, "BARBERIA")).toBe(50);
  expect(turnDurationMinutes(80, "BARBERIA")).toBe(80);
  expect(turnDurationMinutes(20, "SPA")).toBe(20);
  expect(turnDurationMinutes(undefined, "BARBERIA")).toBe(45);
});

test("a las 01:16 de Lima solo propone inicios de grilla dentro de cada tramo abierto", () => {
  const date = "2026-12-24";
  const hours = [{ openMinute: 600, closeMinute: 780 }, { openMinute: 840, closeMinute: 1260 }];
  const busy = [TimeSlot.create(shopInstant(date, 640), shopInstant(date, 659))];
  const slots = availableSlots({ date, hours, busy, durationMinutes: 15, now: new Date("2026-12-24T01:16:00-05:00"), immediate: true });
  expect(slots[0].start).toEqual(shopInstant(date, 600));
  expect(slots.every((slot) => hours.some((hour) => slot.start >= shopInstant(date, hour.openMinute) && slot.end <= shopInstant(date, hour.closeMinute)))).toBe(true);
  expect(slots.every((slot) => slot.start.getMinutes() % 15 === 0 && slot.start.getSeconds() === 0)).toBe(true);
  expect(slots.every((slot) => busy.every((block) => !slot.overlaps(block)))).toBe(true);
});
