import { afterEach, expect, test, vi } from "vitest";
import { DEFAULT_SITE_SETTINGS } from "@/core/entities/site";
import type { AiAssistantPort } from "@/application/ports/assistant";
import { ConversationAssistant } from "./conversation-assistant";
import { aiAssistantEnabled, type AssistantDeps, selectAssistant } from "./select-assistant";

const basic: AiAssistantPort = { handleMessage: async () => ({ kind: "no-code" }) };
const deps: AssistantDeps = {
  fallback: basic,
  tools: { executeTool: async () => ({ ok: true, data: {} }) },
  conversations: { recent: async () => [], since: async () => [], countUserTurns: async () => 0, append: async () => {} },
  messaging: { sendText: async () => {}, sendTemplate: async () => {} },
  siteSettings: { get: async () => DEFAULT_SITE_SETTINGS, save: async () => {} },
  services: { findAllActive: async () => [] } as never,
  barbers: { findAllActive: async () => [] } as never,
  schedule: { findBusinessHours: async () => [] },
  pause: { active: async () => null, handoff: async () => {} },
  push: { notifyHandoff: async () => ({ sent: 0, removed: 0, failed: 0 }), notifyRateLimit: async () => ({ sent: 0, removed: 0, failed: 0 }) },
  customers: { findByPhone: async () => null },
  now: () => new Date(),
};

const incoming = { id: "wamid.prueba", from: "51900000001", text: "Quiero consultar mis citas" };
const textResponse = (content: string) => Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
const credentials = { ANTHROPIC_API_KEY: "claude-test", OPENAI_API_KEY: "openai-test", GROQ_API_KEY: "groq-test" };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("sin claves, con IA desactivada o sin WhatsApp atiende el asistente básico", () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(selectAssistant({}, deps)).toBe(basic);
  expect(selectAssistant({ ...credentials, AI_PROVIDER: "" }, deps)).toBe(basic);
  expect(selectAssistant({ ...credentials, AI_PROVIDER: "basic" }, deps)).toBe(basic);
  expect(selectAssistant({ ...credentials, AI_PROVIDER: "otro" }, deps)).toBe(basic);
  expect(selectAssistant(credentials, { ...deps, messaging: null })).toBe(basic);
  expect(selectAssistant({ AI_PROVIDER: "groq", GROQ_API_KEY: "test" }, deps)).toBeInstanceOf(ConversationAssistant);
});

test("la disponibilidad de IA considera las claves de toda la cadena", () => {
  expect(aiAssistantEnabled({ ANTHROPIC_API_KEY: "test" })).toBe(true);
  expect(aiAssistantEnabled({ OPENAI_API_KEY: "test" })).toBe(true);
  expect(aiAssistantEnabled({ GROQ_API_KEY: "test" })).toBe(true);
  expect(aiAssistantEnabled({ AI_PROVIDER: "anthropic" })).toBe(false);
  expect(aiAssistantEnabled({ AI_PROVIDER: "", OPENAI_API_KEY: "test" })).toBe(false);
});

test("Anthropic es el proveedor principal cuando no se especifica otro", async () => {
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    stop_reason: "end_turn", content: [{ type: "text", text: "¿Qué día te sirve?" }],
  }));
  vi.stubGlobal("fetch", fetchImpl);
  const sendText = vi.fn();
  await selectAssistant(credentials, { ...deps, messaging: { ...deps.messaging!, sendText } }).handleMessage(incoming);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(fetchImpl.mock.calls[0][0]).toBe("https://api.anthropic.com/v1/messages");
  expect(sendText).toHaveBeenCalledExactlyOnceWith(incoming.from, "¿Qué día te sirve?");
});

test.each([429, 503, "timeout"] as const)("si Anthropic falla por %s, OpenAI responde en ese turno", async (failure) => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const fetchImpl = vi.fn<typeof fetch>();
  if (failure === "timeout") fetchImpl.mockRejectedValueOnce(new DOMException("Tiempo agotado", "TimeoutError"));
  else fetchImpl.mockResolvedValueOnce(new Response(null, { status: failure }));
  fetchImpl.mockResolvedValueOnce(textResponse("Mañana hay espacio."));
  vi.stubGlobal("fetch", fetchImpl);
  const sendText = vi.fn();
  const handleMessage = vi.fn(basic.handleMessage);
  await selectAssistant(credentials, {
    ...deps, fallback: { handleMessage }, messaging: { ...deps.messaging!, sendText },
  }).handleMessage(incoming);
  expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
    "https://api.anthropic.com/v1/messages", "https://api.openai.com/v1/chat/completions",
  ]);
  expect(sendText).toHaveBeenCalledExactlyOnceWith(incoming.from, "Mañana hay espacio.");
  expect(handleMessage).not.toHaveBeenCalled();
});

test("omite un proveedor sin clave y respeta el respaldo configurado", async () => {
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(textResponse("Hola."));
  vi.stubGlobal("fetch", fetchImpl);
  await selectAssistant({ AI_FALLBACK_PROVIDER: "groq", OPENAI_API_KEY: "test", GROQ_API_KEY: "test" }, deps).handleMessage(incoming);
  expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual(["https://api.groq.com/openai/v1/chat/completions"]);
});

test("OpenAI continúa desde los resultados de Anthropic y no vuelve a ejecutar la consulta", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const name = "listar_catalogo_y_mis_citas";
  const fetched = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({
      stop_reason: "tool_use", content: [{ type: "tool_use", id: "toolu_first", name, input: {} }],
    }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(textResponse("No tienes citas vigentes."));
  vi.stubGlobal("fetch", fetched);
  const executeTool = vi.fn(async () => ({ ok: true as const, data: { myActiveAppointments: [] } }));
  const sendText = vi.fn();
  await selectAssistant(credentials, {
    ...deps, tools: { executeTool }, messaging: { ...deps.messaging!, sendText },
  }).handleMessage(incoming);
  expect(executeTool).toHaveBeenCalledTimes(1);
  expect(fetched.mock.calls.map(([url]) => url)).toEqual([
    "https://api.anthropic.com/v1/messages", "https://api.anthropic.com/v1/messages", "https://api.openai.com/v1/chat/completions",
  ]);
  const body = JSON.parse(String(fetched.mock.calls[2][1]?.body));
  expect(body.messages.slice(-2)).toEqual([
    { role: "assistant", tool_calls: [{ id: "toolu_first", type: "function", function: { name, arguments: "{}" } }] },
    { role: "tool", tool_call_id: "toolu_first", content: '{"ok":true,"data":{"myActiveAppointments":[]}}' },
  ]);
  expect(sendText).toHaveBeenCalledExactlyOnceWith(incoming.from, "No tienes citas vigentes.");
});

test("cuando también falla Groq, se usa el asistente básico una sola vez", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", fetchImpl);
  const handleMessage = vi.fn(basic.handleMessage);
  const assistant = selectAssistant(credentials, { ...deps, fallback: { handleMessage } });
  expect(await assistant.handleMessage(incoming)).toEqual({ kind: "no-code" });
  expect(handleMessage).toHaveBeenCalledExactlyOnceWith(incoming);
  expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
    "https://api.anthropic.com/v1/messages",
    "https://api.openai.com/v1/chat/completions",
    "https://api.groq.com/openai/v1/chat/completions",
    "https://api.groq.com/openai/v1/chat/completions",
  ]);
});
