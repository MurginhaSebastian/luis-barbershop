import { createHmac } from "node:crypto";
import { describe, expect, test, vi } from "vitest";
import { isSignedByMeta, readWhatsAppConfig, sentByApi, WhatsAppCloudSender } from "./whatsapp-cloud";

function sender(status = 200, body = "{}") {
  const fetchImpl = vi.fn<typeof fetch>(async () => new Response(body, { status }));
  return { fetchImpl, sender: new WhatsAppCloudSender({ token: "tok", phoneNumberId: "123" }, fetchImpl) };
}
const sentBody = (fetchImpl: ReturnType<typeof sender>["fetchImpl"]) => JSON.parse(String(fetchImpl.mock.calls[0][1]?.body));

describe("WhatsAppCloudSender", () => {
  test("texto: al número con +, con el token del negocio", async () => {
    const { fetchImpl, sender: s } = sender();
    await s.sendText("51900000001", "Tu cita quedó confirmada.");
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://graph.facebook.com/v27.0/123/messages");
    expect(init?.headers).toMatchObject({ Authorization: "Bearer tok", "Content-Type": "application/json" });
    expect(sentBody(fetchImpl)).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "+51900000001",
      type: "text",
      text: { body: "Tu cita quedó confirmada." },
    });
  });

  test("texto para clientes: medianoche, mediodía y horas de tarde", async () => {
    const { fetchImpl, sender: s } = sender();
    await s.sendText("51900000001", "00:00, 12:00, 17:00 o 21:00");
    expect(sentBody(fetchImpl).text.body).toBe("12:00 a. m., 12:00 p. m., 5:00 p. m. o 9:00 p. m.");
  });

  test("normaliza sufijos contradictorios y deja estable una hora ya formateada", async () => {
    const { fetchImpl, sender: s } = sender();
    await s.sendText("51900000001", "14:00p.m., 14:30 o 2:30 p. m. | 00:00 AM y 12:00 am | 2026-11-16T14:00:00-05:00");
    expect(sentBody(fetchImpl).text.body).toBe("2:00 p. m., 2:30 p. m. o 2:30 p. m. | 12:00 a. m. y 12:00 a. m. | 2026-11-16T14:00:00-05:00");
  });

  test("normaliza la hora en los parámetros del recordatorio", async () => {
    const { fetchImpl, sender: s } = sender();
    await s.sendTemplate("51900000001", "recordatorio_cita", ["Pedro", "14:30", "14:15p.m."]);
    expect(sentBody(fetchImpl).template.components[0].parameters.map((p: { text: string }) => p.text))
      .toEqual(["Pedro", "2:30 p. m.", "2:15 p. m."]);
  });

  test("plantilla: en el idioma con que se registró en Meta, con sus parámetros en orden", async () => {
    const { fetchImpl, sender: s } = sender();
    await s.sendTemplate("51900000001", "cita_vencida", ["Pedro", "lun 16 nov, 10:00"]);
    expect(sentBody(fetchImpl).template).toEqual({
      name: "cita_vencida",
      language: { code: "es_PE" },
      components: [{ type: "body", parameters: [{ type: "text", text: "Pedro" }, { type: "text", text: "lun 16 nov, 10:00 a. m." }] }],
    });
  });

  test("plantilla con botones de respuesta rápida: cada uno devuelve su texto", async () => {
    const { fetchImpl, sender: s } = sender();
    await s.sendTemplate("51900000001", "recordatorio_cita", ["Pedro"], ["Confirmo mi cita KRT482", "Cancelar KRT482"]);
    expect(sentBody(fetchImpl).template.language).toEqual({ code: "es" });
    expect(sentBody(fetchImpl).template.components.slice(1)).toEqual([
      { type: "button", sub_type: "quick_reply", index: "0", parameters: [{ type: "payload", payload: "Confirmo mi cita KRT482" }] },
      { type: "button", sub_type: "quick_reply", index: "1", parameters: [{ type: "payload", payload: "Cancelar KRT482" }] },
    ]);
  });

  test("en pruebas puede apuntar a otro servidor", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response("{}"));
    await new WhatsAppCloudSender({ token: "t", phoneNumberId: "9", apiUrl: "http://localhost:3199" }, fetchImpl).sendText("51900000001", "x");
    expect(fetchImpl.mock.calls[0][0]).toBe("http://localhost:3199/9/messages");
  });

  test("sentByApi reconoce el id que Meta devolvió al enviar; uno ajeno no", async () => {
    const { sender: s } = sender(200, '{"messages":[{"id":"wamid.API1"}]}');
    await s.sendText("51900000001", "hola");
    expect(sentByApi("wamid.API1")).toBe(true);
    expect(sentByApi("wamid.DE.LUIS")).toBe(false);
  });

  test("un cuerpo vacío o sin id no rompe el envío", async () => {
    await expect(sender(200, "").sender.sendText("51900000001", "hola")).resolves.toBeUndefined();
    await expect(sender(200, '{"messages":[]}').sender.sendText("51900000001", "hola")).resolves.toBeUndefined();
  });

  test("los ids se olvidan a los 10 minutos", async () => {
    vi.useFakeTimers();
    try {
      const { sender: s } = sender(200, '{"messages":[{"id":"wamid.VIEJO"}]}');
      await s.sendText("51900000001", "hola");
      vi.advanceTimersByTime(9 * 60_000);
      expect(sentByApi("wamid.VIEJO")).toBe(true);
      vi.advanceTimersByTime(2 * 60_000);
      expect(sentByApi("wamid.VIEJO")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  test("si Meta rechaza el mensaje, el error dice por qué", async () => {
    const { sender: s } = sender(400, '{"error":{"message":"Template name does not exist"}}');
    await expect(s.sendText("51900000001", "hola")).rejects.toThrow(/400.*Template name does not exist/);
  });
});

describe("isSignedByMeta", () => {
  const body = '{"object":"whatsapp_business_account"}';
  const sign = (text: string, secret = "secreto") => `sha256=${createHmac("sha256", secret).update(text).digest("hex")}`;

  test("acepta el cuerpo firmado con el secreto de la app", () => {
    expect(isSignedByMeta(body, sign(body), "secreto")).toBe(true);
  });

  test.each([
    ["sin cabecera", null],
    ["otro secreto", sign(body, "otro")],
    ["el cuerpo cambiado", sign(`${body} `)],
    ["sin el prefijo sha256=", sign(body).slice(7)],
    ["basura", "sha256=zz"],
  ])("rechaza %s", (_, header) => {
    expect(isSignedByMeta(body, header, "secreto")).toBe(false);
  });
});

test("readWhatsAppConfig exige las cinco variables y deja el número en cifras", () => {
  const env = {
    WHATSAPP_TOKEN: "t",
    WHATSAPP_PHONE_NUMBER_ID: "1",
    WHATSAPP_APP_SECRET: "s",
    WHATSAPP_VERIFY_TOKEN: "v",
    WHATSAPP_DISPLAY_NUMBER: "+51 911 111 111",
  };
  expect(readWhatsAppConfig(env)).toEqual({ token: "t", phoneNumberId: "1", appSecret: "s", verifyToken: "v", displayNumber: "51911111111" });
  expect(readWhatsAppConfig({ ...env, WHATSAPP_DISPLAY_NUMBER: "911111111" })?.displayNumber).toBe("51911111111");
  expect(readWhatsAppConfig({ ...env, WHATSAPP_APP_SECRET: "" })).toBeNull();
  // Sin número no hay a quién escribir para confirmar.
  expect(readWhatsAppConfig({ ...env, WHATSAPP_DISPLAY_NUMBER: "" })).toBeNull();
  expect(readWhatsAppConfig({ ...env, WHATSAPP_DISPLAY_NUMBER: "texto51911111111" })).toBeNull();
  expect(readWhatsAppConfig({ ...env, WHATSAPP_DISPLAY_NUMBER: "51" })).toBeNull();
  expect(readWhatsAppConfig({ ...env, WHATSAPP_API_URL: "http://localhost:3199" })?.apiUrl).toBe("http://localhost:3199");
});

test("readWhatsAppConfig acepta WHATSAPP_ACCESS_TOKEN y WHATSAPP_TOKEN gana si están los dos", () => {
  const rest = {
    WHATSAPP_PHONE_NUMBER_ID: "1",
    WHATSAPP_APP_SECRET: "s",
    WHATSAPP_VERIFY_TOKEN: "v",
    WHATSAPP_DISPLAY_NUMBER: "51911111111",
  };
  expect(readWhatsAppConfig({ ...rest, WHATSAPP_ACCESS_TOKEN: "meta" })?.token).toBe("meta");
  expect(readWhatsAppConfig({ ...rest, WHATSAPP_TOKEN: "t", WHATSAPP_ACCESS_TOKEN: "meta" })?.token).toBe("t");
});
