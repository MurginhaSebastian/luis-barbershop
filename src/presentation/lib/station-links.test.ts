import { expect, test } from "vitest";
import { stationLinks } from "./station-links";
import { stationQr } from "./station-qr";

const phone = "51900000000";
const barber = { staffId: "id", slug: "keyler", name: "Keyler", area: "BARBERIA" } as const;

test("comparte directamente el bot oficial con el mensaje prellenado", () => {
  const links = stationLinks(phone, barber)!;
  const whatsapp = new URL(links.whatsapp);
  expect(whatsapp.origin + whatsapp.pathname).toBe("https://wa.me/" + phone);
  expect(whatsapp.searchParams.get("text")).toBe("Hola, quiero cortarme con Keyler");
  expect(stationLinks(null, barber)).toBeNull();
  expect(stationLinks("9", barber)).toBeNull();
  expect(stationLinks("no-numero", barber)).toBeNull();
});

test.each(["950884609", "51950884609", "+51 950 884 609"])("el QR y el enlace usan un único prefijo 51 para %s", (number) => {
  expect(new URL(stationLinks(number, barber)!.whatsapp).pathname).toBe("/51950884609");
});

test("el enlace de Spa usa su mensaje y el QR se genera como un PNG de 640 px", async () => {
  const links = stationLinks(phone, { ...barber, slug: "jessi", name: "Jessi", area: "SPA" })!;
  expect(new URL(links.whatsapp).searchParams.get("text")).toBe("Hola, quiero reservar en Spa con Jessi");
  const data = await stationQr(links.whatsapp);
  expect(data).toMatch(/^data:image\/png;base64,/);
  const image = Buffer.from(data.split(",")[1], "base64");
  expect(image.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect([image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual([640, 640]);
});
