import { expect, test, vi } from "vitest";
import { OwnerAssistant } from "./owner-assistant";
import type { OwnerPreparation } from "./owner-action";

const phone = "51912345678";
const now = new Date("2026-12-22T13:00:00Z");
function setup() {
  let stored: OwnerPreparation | null = null;
  let expiry = now.getTime();
  const clock = { now };
  const complete = vi.fn().mockResolvedValue({ tool_calls: [{ id: "1", function: { name: "preparar_accion", arguments: JSON.stringify({
    action: { kind: "booking", area: "barberia", mode: "sequential", customerName: "Carlos", people: [{}], start: "2026-12-22T18:00:00-05:00" },
  }) } }] });
  const execute = vi.fn().mockResolvedValue("Reserva registrada.");
  const send = vi.fn().mockResolvedValue(undefined);
  const transcribe = vi.fn().mockResolvedValue("Agendar a Carlos");
  const assistant = new OwnerAssistant({
    phone, model: { complete }, stt: { transcribe },
    download: async () => ({ audio: Buffer.from("voice"), mimeType: "audio/ogg" }),
    send, context: async () => "contexto",
    prepare: async (action) => ({ action, summary: "Carlos sin teléfono" }),
    execute, now: () => clock.now,
    pending: {
      save: async (_, action, instant) => { stored = action; expiry = instant.getTime() + 5 * 60_000; },
      take: async (_, instant) => { const action = stored; stored = null; return action && instant.getTime() >= expiry ? "expired" : action; },
    },
  });
  return { assistant, execute, send, complete, clock, transcribe };
}

test("audio propone una cita sin teléfono y solamente Sí autoriza la escritura", async () => {
  const t = setup();
  await t.assistant.handleMessage({ id: "1", from: phone, text: "", media: "audio", audioId: "123" });
  expect(t.complete).toHaveBeenCalledTimes(1);
  expect(t.execute).not.toHaveBeenCalled();
  expect(t.send).toHaveBeenLastCalledWith(phone, expect.stringContaining("¿Confirmo?"));
  await t.assistant.handleMessage({ id: "2", from: phone, text: "Sí" });
  expect(t.execute.mock.calls[0][0].action.customerPhone).toBeUndefined();
  await t.assistant.handleMessage({ id: "3", from: phone, text: "Sí" });
  expect(t.execute).toHaveBeenCalledTimes(1);
});

test("un remitente externo, No, vencimiento y audio vacío nunca ejecutan", async () => {
  const t = setup();
  await t.assistant.handleMessage({ id: "0", from: "51911111111", text: "Agendar" });
  expect(t.complete).not.toHaveBeenCalled();
  await t.assistant.handleMessage({ id: "1", from: phone, text: "Agendar" });
  await t.assistant.handleMessage({ id: "2", from: phone, text: "No" });
  await t.assistant.handleMessage({ id: "3", from: phone, text: "Agendar" });
  t.clock.now = new Date(now.getTime() + 300_000);
  await t.assistant.handleMessage({ id: "4", from: phone, text: "Ok" });
  t.transcribe.mockResolvedValue("");
  await t.assistant.handleMessage({ id: "5", from: phone, text: "", media: "audio", audioId: "123" });
  expect(t.complete).toHaveBeenCalledTimes(2);
  expect(t.execute).not.toHaveBeenCalled();
  expect(t.send).toHaveBeenLastCalledWith(phone, expect.stringContaining("No pude transcribir"));
});

test("el modelo nunca puede asignar el WhatsApp personal del propietario a una cita", async () => {
  const t = setup();
  t.complete.mockResolvedValue({ tool_calls: [{ id: "1", function: { name: "preparar_accion", arguments: JSON.stringify({
    action: { kind: "booking", area: "barberia", mode: "sequential", customerName: "Carlos", customerPhone: phone, people: [{}], start: "2026-12-22T18:00:00-05:00" },
  }) } }] });
  await t.assistant.handleMessage({ id: "1", from: phone, text: "Agendar a Carlos" });
  await t.assistant.handleMessage({ id: "2", from: phone, text: "Sí" });
  expect(t.execute).not.toHaveBeenCalled();
});

test("pausar nuevos cortes requiere confirmación vigente y admite restricciones de silla o local", async () => {
  const t = setup();
  const action = { kind: "capacity", operation: "pause", staffId: "b86c214d-4889-447e-8fb0-0141f20e1de2", toTime: "18:00" };
  t.complete.mockResolvedValue({ tool_calls: [{ function: { name: "preparar_accion", arguments: JSON.stringify({ action }) } }] });
  await t.assistant.handleMessage({ id: "1", from: phone, text: "Ya no recibas más cortes hoy para Miguel" });
  expect(t.execute).not.toHaveBeenCalled();
  await t.assistant.handleMessage({ id: "2", from: phone, text: "Sí" });
  expect(t.execute).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action }), now);
  t.complete.mockResolvedValue({ tool_calls: [{ function: { name: "preparar_accion", arguments: JSON.stringify({ action: { ...action, staffId: null } }) } }] });
  await t.assistant.handleMessage({ id: "3", from: phone, text: "Pausa los nuevos cortes en todo el local" });
  t.clock.now = new Date(now.getTime() + 300_000);
  await t.assistant.handleMessage({ id: "4", from: phone, text: "Sí" });
  expect(t.execute).toHaveBeenCalledTimes(1);
  expect(t.send).toHaveBeenLastCalledWith(phone, expect.stringContaining("venció"));
});
