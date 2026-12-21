import { expect, test } from "vitest";
import { TimeSlot } from "@/core/entities/time-slot";
import type { ScheduleBlock } from "@/core/entities/catalog";
import { EarlyClosureUseCase, isEarlyClosure } from "./early-closure";

test("el cierre de hoy acaba exactamente a medianoche de Lima y la apertura se ajusta al horario", async () => {
  const now = new Date("2026-11-02T23:15:00-05:00");
  const midnight = new Date("2026-11-03T00:00:00-05:00");
  const block: ScheduleBlock = {
    id: "closure", barberId: null, slot: TimeSlot.create(now, midnight), reason: "Cierre anticipado",
  };
  const closure = new EarlyClosureUseCase({
    schedule: {
      findBlocksFrom: async () => [block],
      findBusinessHours: async (day) => day === 3 ? [{ openMinute: 600, closeMinute: 720 }] : [],
      setEarlyClosure: async () => {},
    },
    appointments: { findInRange: async () => [] },
    now: () => now,
  });
  expect(isEarlyClosure(block, now)).toBe(true);
  expect(isEarlyClosure(block, new Date(midnight.getTime() - 1))).toBe(true);
  expect(isEarlyClosure(block, midnight)).toBe(false);
  expect(await closure.status()).toEqual({ closed: true, reopening: "miércoles, 4 de noviembre a las 10:00" });
  expect(await closure.status(midnight)).toEqual({ closed: false, reopening: null });
});
