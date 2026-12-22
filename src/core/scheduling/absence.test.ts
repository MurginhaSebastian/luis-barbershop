import { describe, expect, it } from "vitest";
import { absenceSlots, activeQuickAbsence, ABSENT_TODAY_REASON } from "./absence";

const now = new Date("2026-12-23T03:30:00Z");
const input = { barberId: "barber", from: "2026-12-22", to: "2026-12-24", reason: "Permiso" };

describe("ausencias en Lima", () => {
  it("expira al cambiar el día local, aun cuando UTC ya es el día siguiente", () => {
    const [slot] = absenceSlots({ ...input, quick: true }, now);
    const block = { ...input, reason: ABSENT_TODAY_REASON, slot };
    expect(slot.end.toISOString()).toBe("2026-12-23T05:00:00.000Z");
    expect(activeQuickAbsence(block, "barber", now)).toBe(true);
    expect(activeQuickAbsence(block, "barber", slot.end)).toBe(false);
  });
  it("aplica una franja independiente a cada fecha del rango", () => {
    const slots = absenceSlots({ ...input, fromTime: "09:00", toTime: "12:00" }, now);
    expect(slots.map((slot) => slot.start.toISOString())).toEqual(["2026-12-23T14:00:00.000Z", "2026-12-24T14:00:00.000Z"]);
    expect(slots.every((slot) => slot.end.getTime() - slot.start.getTime() === 3 * 60 * 60 * 1000)).toBe(true);
  });
  it("incluye ambos días extremos en un periodo completo", () => {
    const [slot] = absenceSlots(input, now);
    expect(slot.start.toISOString()).toBe("2026-12-22T05:00:00.000Z");
    expect(slot.end.toISOString()).toBe("2026-12-25T05:00:00.000Z");
  });
});
