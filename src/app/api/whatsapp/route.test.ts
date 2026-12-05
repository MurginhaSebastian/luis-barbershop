import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { GET, POST } from "./route";

const CONFIG = { token: "t", phoneNumberId: "PHONE1", appSecret: "secreto", verifyToken: "verificame", displayNumber: "51911111111" };

const mocks = vi.hoisted(() => ({
  config: null as null | typeof CONFIG,
  handleMessage: vi.fn(),
  notifyConfirmed: vi.fn(),
  notifyCancelled: vi.fn(),
  afterResponse: [] as (() => unknown)[],
  claim: vi.fn(),
  batcher: null as null | { add: ReturnType<typeof vi.fn> },
  luisAttends: vi.fn(),
  apiIds: new Set<string>(),
}));
vi.mock("@/infrastructure/whatsapp/whatsapp-cloud", async (original) => ({
  ...(await original<typeof import("@/infrastructure/whatsapp/whatsapp-cloud")>()),
  sentByApi: (id: string) => mocks.apiIds.has(id),
}));
vi.mock("@/infrastructure/container", () => ({
  getWhatsAppConfig: () => mocks.config,
  getMessageBatcher: () => mocks.batcher,
  getUseCases: () => ({
    wasSentByApi: async (id: string) => id === "wamid.durable",
    incomingMessages: { execute: mocks.handleMessage, claim: mocks.claim },
    assistantPause: { luisAttends: mocks.luisAttends },
    managePush: { notifyConfirmed: mocks.notifyConfirmed, notifyCancelled: mocks.notifyCancelled },
  }),
}));
vi.mock("next/server", () => ({ after: (task: () => unknown) => mocks.afterResponse.push(task) }));

const URL_BASE = "https://barberia.example/api/whatsapp";

function textMessage(body: string, { phoneNumberId = "PHONE1", from = "51900000001", id = "wamid.1" } = {}) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "51900000000", phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: "Pedro" }, wa_id: from }],
              messages: [{ from, id, timestamp: "1762900000", type: "text", text: { body } }],
            },
          },
        ],
      },
    ],
  };
}

function post(payload: unknown, { secret = "secreto", raw }: { secret?: string; raw?: string } = {}) {
  const body = raw ?? JSON.stringify(payload);
  const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  return POST(new Request(URL_BASE, { method: "POST", body, headers: { "x-hub-signature-256": signature } }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.config = CONFIG;
  mocks.afterResponse.length = 0;
  mocks.batcher = null;
  mocks.apiIds.clear();
  mocks.claim.mockResolvedValue(true);
  mocks.handleMessage.mockResolvedValue({ kind: "no-code" });
});

describe("verificación de Meta (GET)", () => {
  const verify = (token: string) =>
    GET(new Request(`${URL_BASE}?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=12345`));

  test("con el token correcto devuelve el desafío", async () => {
    const response = verify("verificame");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("12345");
  });

  test("con otro token, o sin WhatsApp configurado, se niega", () => {
    expect(verify("otro").status).toBe(403);
    mocks.config = null;
    expect(verify("verificame").status).toBe(403);
  });
});

describe("agrupador de textos", () => {
  beforeEach(() => {
    mocks.batcher = { add: vi.fn().mockResolvedValue(undefined) };
  });

  test("un texto se reclama, responde 200 sin atenderlo y se agrupa después", async () => {
    const response = await post(textMessage("quiero un fade"));
    expect(response.status).toBe(200);
    expect(mocks.claim).toHaveBeenCalledWith("wamid.1");
    expect(mocks.handleMessage).not.toHaveBeenCalled();
    expect(mocks.batcher!.add).not.toHaveBeenCalled();
    await mocks.afterResponse[0]();
    expect(mocks.batcher!.add).toHaveBeenCalledWith({ id: "wamid.1", from: "51900000001", text: "quiero un fade" });
  });

  test("un repetido de Meta (ya reclamado) no se agrupa", async () => {
    mocks.claim.mockResolvedValue(false);
    expect((await post(textMessage("quiero un fade"))).status).toBe(200);
    expect(mocks.afterResponse).toHaveLength(0);
  });

  test("un lote que falla se registra, no rompe el aviso", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.batcher!.add.mockRejectedValue(new Error("caído"));
    await post(textMessage("quiero un fade"));
    await mocks.afterResponse[0]();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  test("un código, un botón o una foto se atienden al momento", async () => {
    await post(textMessage("Confirmo mi cita KRT482"));
    const button = textMessage("x");
    const m = button.entry[0].changes[0].value.messages[0] as Record<string, unknown>;
    m.type = "button";
    delete m.text;
    m.button = { payload: "quiero un fade" };
    await post(button);
    const image = textMessage("x");
    image.entry[0].changes[0].value.messages[0].type = "image";
    await post(image);
    expect(mocks.handleMessage).toHaveBeenCalledTimes(3);
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.afterResponse).toHaveLength(0);
  });
});

describe("ecos de Luis (smb_message_echoes)", () => {
  function echo({ to = "51900000001", id = "wamid.ECO", phoneNumberId = "PHONE1" }: { to?: string; id?: string; phoneNumberId?: string } = {}) {
    return {
      object: "whatsapp_business_account",
      entry: [
        {
          id: "WABA",
          changes: [
            {
              field: "smb_message_echoes",
              value: {
                messaging_product: "whatsapp",
                metadata: { display_phone_number: "51900000000", phone_number_id: phoneNumberId },
                message_echoes: [{ from: "51900000000", ...(to && { to }), id, timestamp: "1762900000", type: "text", text: { body: "Hola" } }],
              },
            },
          ],
        },
      ],
    };
  }

  test("un eco de Luis con destinatario pausa ese chat", async () => {
    expect((await post(echo())).status).toBe(200);
    expect(mocks.luisAttends).toHaveBeenCalledWith("51900000001", expect.any(String));
    expect(mocks.handleMessage).not.toHaveBeenCalled();
  });

  test("se ignoran el eco de nuestra API, el que no trae destinatario y el de otro phone_number_id", async () => {
    mocks.apiIds.add("wamid.API");
    await post(echo({ id: "wamid.API" }));
    await post(echo({ id: "wamid.durable" }));
    await post(echo({ to: "" }));
    await post(echo({ phoneNumberId: "OTRO" }));
    expect(mocks.luisAttends).not.toHaveBeenCalled();
  });
});

describe("avisos de Meta (POST)", () => {
  test("un mensaje de texto firmado llega al caso de uso con su número y su texto", async () => {
    const response = await post(textMessage("Confirmo mi cita KRT482"));
    expect(response.status).toBe(200);
    expect(mocks.handleMessage).toHaveBeenCalledWith({ id: "wamid.1", from: "51900000001", text: "Confirmo mi cita KRT482" });
  });

  test("sin firma válida no se atiende nada", async () => {
    expect((await post(textMessage("Confirmo mi cita KRT482"), { secret: "otro" })).status).toBe(401);
    const unsigned = await POST(new Request(URL_BASE, { method: "POST", body: JSON.stringify(textMessage("hola")) }));
    expect(unsigned.status).toBe(401);
    expect(mocks.handleMessage).not.toHaveBeenCalled();
  });

  test("sin WhatsApp configurado el webhook no existe", async () => {
    mocks.config = null;
    expect((await post(textMessage("hola"))).status).toBe(404);
  });

  test("un cuerpo firmado que no es JSON es un error del que llama", async () => {
    expect((await post(null, { raw: "{no es json" })).status).toBe(400);
  });

  test("los estados de entrega y otros tipos de aviso se aceptan sin hacer nada", async () => {
    const status = { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { statuses: [{ id: "wamid.9", status: "read" }] } }] }] };
    expect((await post(status)).status).toBe(200);
    expect((await post({ object: "page", entry: [] })).status).toBe(200);
    expect(mocks.handleMessage).not.toHaveBeenCalled();
  });

  test("una foto llega como multimedia, sin texto", async () => {
    const image = textMessage("x");
    image.entry[0].changes[0].value.messages[0].type = "image";
    await post(image);
    expect(mocks.handleMessage).toHaveBeenCalledWith({ id: "wamid.1", from: "51900000001", text: "", media: true });
  });

  test("mensajes de otro número del negocio, reacciones o sin remitente se ignoran", async () => {
    await post(textMessage("Confirmo mi cita KRT482", { phoneNumberId: "OTRO" }));
    const reaction = textMessage("x");
    reaction.entry[0].changes[0].value.messages[0].type = "reaction";
    await post(reaction);
    const noSender = textMessage("Confirmo mi cita KRT482");
    delete (noSender.entry[0].changes[0].value.messages[0] as { from?: string }).from;
    await post(noSender);
    expect(mocks.handleMessage).not.toHaveBeenCalled();
  });

  test("al confirmar, avisa al barbero después de responder", async () => {
    const appointment = { id: "a1" };
    mocks.handleMessage.mockResolvedValue({ kind: "confirmed", appointment });
    mocks.notifyConfirmed.mockResolvedValue({ sent: 1, removed: 0, failed: 0 });
    await post(textMessage("Confirmo mi cita KRT482"));
    expect(mocks.notifyConfirmed).not.toHaveBeenCalled();
    await mocks.afterResponse[0]();
    expect(mocks.notifyConfirmed).toHaveBeenCalledWith(appointment);
  });

  test("tocar un botón del aviso de -35 min llega como el texto del botón", async () => {
    const reply = textMessage("x");
    const m = reply.entry[0].changes[0].value.messages[0] as Record<string, unknown>;
    m.type = "button";
    delete m.text;
    m.button = { payload: "Cancelar KRT482", text: "No podré ir" };
    await post(reply);
    expect(mocks.handleMessage).toHaveBeenCalledWith(expect.objectContaining({ text: "Cancelar KRT482" }));
  });

  test.each([
    ["button_reply", { type: "button_reply", button_reply: { id: "Confirmo mi cita KRT482", title: "Sí, voy" } }],
    ["list_reply", { type: "list_reply", list_reply: { id: "Cancelar KRT482", title: "Cancelar", description: "Mi cita" } }],
  ])("un mensaje interactivo (%s) llega con el id de lo que tocó", async (_, interactive) => {
    const reply = textMessage("x");
    const m = reply.entry[0].changes[0].value.messages[0] as Record<string, unknown>;
    m.type = "interactive";
    delete m.text;
    m.interactive = interactive;
    await post(reply);
    const id = (interactive as { button_reply?: { id: string }; list_reply?: { id: string } });
    expect(mocks.handleMessage).toHaveBeenCalledWith(expect.objectContaining({ text: (id.button_reply ?? id.list_reply)!.id }));
  });

  test("al cancelar, también avisa al barbero: la hora quedó libre", async () => {
    const appointment = { id: "a1" };
    mocks.handleMessage.mockResolvedValue({ kind: "cancelled", appointment });
    mocks.notifyCancelled.mockResolvedValue({ sent: 1, removed: 0, failed: 0 });
    await post(textMessage("Cancelar KRT482"));
    await mocks.afterResponse[0]();
    expect(mocks.notifyCancelled).toHaveBeenCalledWith(appointment);
    expect(mocks.notifyConfirmed).not.toHaveBeenCalled();
  });

  test("si algo falla responde 500 para que Meta reintente", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.handleMessage.mockRejectedValue(new Error("base caída"));
    expect((await post(textMessage("Confirmo mi cita KRT482"))).status).toBe(500);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
