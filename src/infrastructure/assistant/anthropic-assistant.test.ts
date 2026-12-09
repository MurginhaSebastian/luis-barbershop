import { expect, test, vi } from "vitest";
import { botToolDefinitions } from "@/application/use-cases/assistant/bot-tools";
import { AnthropicAssistant } from "./anthropic-assistant";
import type { ModelRequest } from "./model-provider";

const request: ModelRequest = {
  messages: [{ role: "system", content: "Gestiona citas." }, { role: "user", content: "Quiero un corte" }],
  tools: botToolDefinitions(),
  withTools: true,
};

test("envía Messages con el catálogo de herramientas y normaliza tool_use", async () => {
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    stop_reason: "tool_use",
    content: [{ type: "text", text: "Voy a consultar." }, {
      type: "tool_use", id: "toolu_1", name: "consultar_huecos_dinamicos",
      input: { serviceIds: ["s1"], date: "2026-12-09" },
    }],
  }));
  const timeout = vi.spyOn(AbortSignal, "timeout");
  try {
    const answer = await new AnthropicAssistant("test", undefined, fetchImpl).complete(request);
    const [url, options] = fetchImpl.mock.calls[0];
    const body = JSON.parse(String(options?.body));
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(options?.headers).toMatchObject({ "x-api-key": "test", "anthropic-version": "2023-06-01" });
    expect(timeout).toHaveBeenCalledWith(15_000);
    expect(body).toMatchObject({
      model: "claude-haiku-5-5", max_tokens: 500, thinking: { type: "disabled" }, system: "Gestiona citas.",
      messages: [{ role: "user", content: [{ type: "text", text: "Quiero un corte" }] }],
      tool_choice: { type: "auto" },
    });
    expect(body).not.toHaveProperty("temperature");
    expect(body.tools.map((tool: { name: string }) => tool.name)).toEqual(request.tools.map((tool) => tool.name));
    expect(body.tools[0].input_schema).toEqual(request.tools[0].parameters);
    expect(answer).toEqual({
      content: "Voy a consultar.",
      tool_calls: [{ id: "toolu_1", function: { name: "consultar_huecos_dinamicos", arguments: '{"serviceIds":["s1"],"date":"2026-12-09"}' } }],
    });
  } finally {
    timeout.mockRestore();
  }
});

test("agrupa los resultados consecutivos y deshabilita nuevas llamadas en la ronda final", async () => {
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    stop_reason: "end_turn", content: [{ type: "text", text: "Hay lugar mañana." }],
  }));
  const name = "listar_catalogo_y_mis_citas";
  const messages: ModelRequest["messages"] = [
    ...request.messages,
    { role: "assistant", tool_calls: ["toolu_1", "toolu_2"].map((id) => ({
      id, type: "function", function: { name, arguments: "{}" },
    })) },
    { role: "tool", tool_call_id: "toolu_1", name, content: '{"ok":true}' },
    { role: "tool", tool_call_id: "toolu_2", name, content: '{"ok":false}' },
  ];
  const result = await new AnthropicAssistant("test", undefined, fetchImpl).complete({ ...request, messages, withTools: false });
  const body = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body));
  expect(body.tool_choice).toEqual({ type: "none" });
  expect(body.messages.at(-1)).toEqual({ role: "user", content: [
    { type: "tool_result", tool_use_id: "toolu_1", content: '{"ok":true}' },
    { type: "tool_result", tool_use_id: "toolu_2", content: '{"ok":false}' },
  ] });
  expect(result.content).toBe("Hay lugar mañana.");
});

test.each([429, 503])("un HTTP %i de Anthropic habilita el respaldo", async (status) => {
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
  await expect(new AnthropicAssistant("test", undefined, fetchImpl).complete(request))
    .rejects.toMatchObject({ canFallback: true });
});
