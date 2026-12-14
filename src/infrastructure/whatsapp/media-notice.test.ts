import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { WhatsAppMediaNotice } from "./media-notice";

const PHONE = "51911111111";
const OTHER = "51922222222";
const REPLY = "Soy el bot IA de D'luiss Barber Shop y por ahora solo leo mensajes de texto. Escríbeme por aquí qué corte y hora deseas.";
const media = (id: string, from = PHONE) => ({ id, from, text: "", media: "text-only" as const });

function setup() {
  const assistant = { handleMessage: vi.fn(async () => ({ kind: "answered" as const })) };
  const sendText = vi.fn(async () => {});
  const pause = { active: vi.fn(async (): Promise<null | { reason: "luis"; until: Date }> => null) };
  const wrapped = new WhatsAppMediaNotice().wrap(assistant, { sendText, sendTemplate: async () => {} }, pause);
  return { ...wrapped, assistant, sendText, pause };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(0);
});
afterEach(() => vi.useRealTimers());

describe("aviso multimedia de WhatsApp", () => {
  test("sticker, audio e imagen comparten 30 segundos por teléfono sin consultar al modelo", async () => {
    const t = setup();
    expect(await t.handleMessage(media("sticker"))).toEqual({ kind: "answered" });
    vi.setSystemTime(1_000);
    expect(await t.handleMessage(media("audio"))).toEqual({ kind: "ignored" });
    vi.setSystemTime(29_999);
    expect(await t.handleMessage(media("image"))).toEqual({ kind: "ignored" });
    expect(await t.handleMessage(media("other", OTHER))).toEqual({ kind: "answered" });
    expect(t.sendText.mock.calls).toEqual([[PHONE, REPLY], [OTHER, REPLY]]);

    vi.setSystemTime(30_000);
    expect(await t.handleMessage(media("after"))).toEqual({ kind: "answered" });
    expect(t.sendText).toHaveBeenNthCalledWith(3, PHONE, REPLY);
    expect(t.assistant.handleMessage).not.toHaveBeenCalled();
  });

  test("atiende los textos durante el cooldown y conserva la pausa humana en multimedia", async () => {
    const t = setup();
    await t.handleMessage(media("audio"));
    const text = { id: "text", from: PHONE, text: "Quiero un corte" };
    await t.handleMessage(text);
    expect(t.assistant.handleMessage).toHaveBeenCalledExactlyOnceWith(text);
    t.pause.active.mockResolvedValueOnce({ reason: "luis", until: new Date(90_000) });
    expect(await t.handleMessage(media("paused", OTHER))).toEqual({ kind: "ignored" });
    expect(t.sendText).toHaveBeenCalledExactlyOnceWith(PHONE, REPLY);
  });

  test("un fallo de envío permite que la bandeja reintente el aviso", async () => {
    const t = setup();
    t.sendText.mockRejectedValueOnce(new Error("envío fallido"));
    await expect(t.handleMessage(media("retry"))).rejects.toThrow("envío fallido");
    expect(await t.handleMessage(media("retry"))).toEqual({ kind: "answered" });
    expect(t.sendText).toHaveBeenCalledTimes(2);
    expect(t.assistant.handleMessage).not.toHaveBeenCalled();
  });
});
