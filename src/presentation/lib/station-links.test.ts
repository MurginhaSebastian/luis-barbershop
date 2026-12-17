import { expect, test } from "vitest";
import { stationLinks } from "./station-links";
import { stationQr } from "./station-qr";

const site = "https://dluissbarbershop.com";
const phone = "51900000000";
const barber = { staffId: "id", slug: "keyler", name: "Keyler", area: "BARBERIA" } as const;

test("comparte la portada por profesional y abre el bot oficial con el mensaje prellenado", () => {
  const links = stationLinks(site, phone, barber)!;
  expect(links.publicLink).toBe(site + "/?barbero=keyler");
  const whatsapp = new URL(links.whatsapp);
  expect(whatsapp.origin + whatsapp.pathname).toBe("https://wa.me/" + phone);
  expect(whatsapp.searchParams.get("text")).toBe("Hola, quiero reservar una cita con Keyler");
  expect(stationLinks(site, null, barber)).toBeNull();
});

test("el enlace de Spa usa su mensaje y el QR se genera como un PNG de 640 px", async () => {
  const links = stationLinks(site, phone, { ...barber, slug: "jessi", name: "Jessi", area: "SPA" })!;
  expect(links.publicLink).toBe(site + "/?profesional=jessi");
  expect(new URL(links.whatsapp).searchParams.get("text")).toBe("Hola, quiero reservar una cita en Spa con Jessi");
  const data = await stationQr(links.whatsapp);
  expect(data).toMatch(/^data:image\/png;base64,/);
  const image = Buffer.from(data.split(",")[1], "base64");
  expect(image.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect([image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual([640, 640]);
});
