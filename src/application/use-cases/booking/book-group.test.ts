import { describe, expect, it } from "vitest";
import { turnDurationMinutes } from "@/core/scheduling/turn-duration";
import { assignParallel } from "./book-group";

describe("paquetes de citas", () => {
  it("asigna profesionales distintos incluso cuando el primero puede atender a ambos", () => {
    const a = { barberId: "a" }, b = { barberId: "b" };
    expect(assignParallel([[a, b], [a]])).toEqual([b, a]);
    expect(assignParallel([[a], [a]])).toBeNull();
  });

  it("aplica el valor por defecto al integrante sin servicio y conserva los servicios más largos", () => {
    expect([15, undefined, 80].map((duration) => turnDurationMinutes(duration, "barberia"))).toEqual([15, 50, 80]);
    expect([20, 80].map((duration) => turnDurationMinutes(duration, "spa"))).toEqual([20, 80]);
  });
});
