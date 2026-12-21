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
