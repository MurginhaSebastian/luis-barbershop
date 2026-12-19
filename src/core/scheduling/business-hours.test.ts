import { expect, test } from "vitest";
import { evaluateBusinessHours } from "./business-hours";
import { TimeSlot } from "../entities/time-slot";

const monday = (time: string) => new Date(`2026-12-14T${time}:00-05:00`);
const splitDay = [{ openMinute: 600, closeMinute: 720 }, { openMinute: 900, closeMinute: 1200 }];
const week = [[], splitDay, splitDay, [], [], [], []];

test("Lima incluye apertura y excluye cierre incluso usando reloj UTC", () => {
  expect(evaluateBusinessHours(week, [], new Date("2026-12-14T15:00:00Z")).isWithinBusinessHours).toBe(true);
  expect(evaluateBusinessHours(week, [], monday("12:00"))).toMatchObject({
    isWithinBusinessHours: false, nextOpening: monday("15:00"), nextOpeningLabel: "Abre hoy a las 15:00",
  });
  expect(evaluateBusinessHours(week, [], monday("20:00"))).toMatchObject({
    isWithinBusinessHours: false, nextOpeningLabel: "Próxima apertura: martes 10:00",
  });
});

test("madrugada y día cerrado tienen próxima apertura o mensaje de cierre", () => {
  expect(evaluateBusinessHours(week, [], monday("01:00"))).toMatchObject({
    isWithinBusinessHours: false, nextOpeningLabel: "Abre hoy a las 10:00",
  });
  expect(evaluateBusinessHours(week, [], new Date("2026-12-13T15:00:00Z"))).toMatchObject({
    isWithinBusinessHours: false, nextOpeningLabel: "Próxima apertura: lunes 10:00",
  });
  expect(evaluateBusinessHours([], [], monday("10:00"))).toMatchObject({
    isWithinBusinessHours: false, nextOpening: null, businessHoursMessage: "Cerrado hoy",
  });
});

test("los bloqueos descuentan la franja abierta y se reabre justo al terminar", () => {
  const blocks = [TimeSlot.create(monday("09:30"), monday("10:30")), TimeSlot.create(monday("10:20"), monday("11:00"))];
  expect(evaluateBusinessHours(week, blocks, monday("10:00"))).toMatchObject({
    isWithinBusinessHours: false, nextOpening: monday("11:00"),
  });
  expect(evaluateBusinessHours(week, blocks, monday("11:00")).isWithinBusinessHours).toBe(true);
});
