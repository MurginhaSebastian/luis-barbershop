import { expect, test } from "vitest";
import { findEffectiveHours, findEffectiveWeeklyHours } from "./effective-hours";
import { loadBusinessHoursStatus } from "./station-business-hours";

test("el horario propio reemplaza toda la semana, incluyendo días de descanso; otras sillas heredan", async () => {
  const staffHours = Array.from({ length: 7 }, (_, day) => day === 1 ? [{ openMinute: 720, closeMinute: 1080 }] : []);
  const schedule = {
    findOwnWeeklyHours: async (id: string) => id === "luis" ? staffHours : null,
    findBusinessHours: async () => [{ openMinute: 600, closeMinute: 1080 }],
    findBlocks: async () => [],
  };
  const now = new Date("2026-11-02T15:30:00Z");
  expect(await findEffectiveWeeklyHours(schedule, "luis")).toEqual(staffHours);
  expect(await findEffectiveHours(schedule, "luis", 2)).toEqual([]);
  expect(await loadBusinessHoursStatus(schedule, "luis", now)).toMatchObject({
    isWithinBusinessHours: false, nextOpeningLabel: "Abre hoy a las 12:00",
  });
  for (const id of ["keyler", "miguel"]) {
    expect(await loadBusinessHoursStatus(schedule, id, now)).toMatchObject({ isWithinBusinessHours: true });
  }
});

test("el cierre del local limita el turno propio y un bloqueo futuro limita la jornada actual", async () => {
  const now = new Date("2026-11-02T22:00:00Z");
  const { TimeSlot } = await import("@/core/entities/time-slot");
  const schedule = {
    findOwnWeeklyHours: async () => Array.from({ length: 7 }, () => [{ openMinute: 480, closeMinute: 1380 }]),
    findBusinessHours: async () => [{ openMinute: 600, closeMinute: 1260 }],
    findBlocks: async () => [TimeSlot.create(new Date("2026-11-03T00:30:00Z"), new Date("2026-11-03T02:00:00Z"))],
  };
  expect(await findEffectiveHours(schedule, "luis", 1)).toEqual([{ openMinute: 600, closeMinute: 1260 }]);
  expect((await loadBusinessHoursStatus(schedule, "luis", now)).effectiveCloseTime).toEqual(new Date("2026-11-03T00:30:00Z"));
});
