import { describe, expect, it } from "vitest";
import { mapsHref } from "./maps";

describe("mapsHref", () => {
  it("prefiere el enlace exacto", () => {
    expect(mapsHref({ address: "Av. Prueba 123", mapsUrl: "https://maps.example.com/x" })).toBe("https://maps.example.com/x");
  });

  it("sin enlace, busca por dirección", () => {
    expect(mapsHref({ address: "Av. Prueba 123, Lima" })).toBe("https://www.google.com/maps/search/?api=1&query=Av.%20Prueba%20123%2C%20Lima");
  });

  it("sin ninguno, no hay enlace", () => {
    expect(mapsHref({})).toBeUndefined();
    expect(mapsHref({ address: "" })).toBeUndefined();
  });

  it("codifica espacios, comas y la ñ", () => {
    expect(mapsHref({ address: "Jr. Año Nuevo, 5" })).toContain("query=Jr.%20A%C3%B1o%20Nuevo%2C%205");
  });
});
