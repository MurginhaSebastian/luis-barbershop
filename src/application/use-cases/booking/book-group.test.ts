import { describe, expect, it } from "vitest";
import { assignParallel, pendingDuration } from "./book-group";

describe("paquetes de citas", () => {
  it("asigna profesionales distintos incluso cuando el primero puede atender a ambos", () => {
    const a = { barberId: "a" }, b = { barberId: "b" };
    expect(assignParallel([[a, b], [a]])).toEqual([b, a]);
    expect(assignParallel([[a], [a]])).toBeNull();
  });

  it("estima un servicio pendiente con el catálogo activo del área", () => {
    const service = { id: "a", name: "Clásico", active: true, priceCents: 1000, durationMinutes: 45 };
    expect(pendingDuration([service, { ...service, area: "spa", durationMinutes: 10 }, { ...service, name: "Cejas", durationMinutes: 15 }], "barberia")).toBe(45);
  });
});
