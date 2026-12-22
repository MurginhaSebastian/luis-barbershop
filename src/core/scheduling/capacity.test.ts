import { describe, expect, it } from "vitest";
import { capacitySlot, capacityWindowSchema } from "./capacity";

const now = new Date("2026-12-22T20:10:00Z");

describe("Pausar nuevos cortes", () => {
  it("por defecto expira a medianoche de Lima", () => {
    const range = capacitySlot({ staffId: null }, now);
    expect(range.start).toEqual(now);
    expect(range.end.toISOString()).toBe("2026-12-23T05:00:00.000Z");
  });

  it("acepta una franja de hoy y recorta las horas que ya pasaron", () => {
    const range = capacitySlot({ staffId: null, fromTime: "14:00", toTime: "18:30" }, now);
    expect(range.start).toEqual(now);
    expect(range.end.toISOString()).toBe("2026-12-22T23:30:00.000Z");
    const future = capacitySlot({ staffId: null, fromTime: "16:00", toTime: "17:00" }, now);
    expect(future.start.toISOString()).toBe("2026-12-22T21:00:00.000Z");
  });

  it("rechaza franjas pasadas, invertidas y horas inválidas", () => {
    expect(() => capacitySlot({ staffId: null, toTime: "14:00" }, now)).toThrow();
    expect(() => capacitySlot({ staffId: null, fromTime: "20:00", toTime: "19:00" }, now)).toThrow();
    expect(capacityWindowSchema.safeParse({ staffId: null, fromTime: "28:00" }).success).toBe(false);
  });
});
