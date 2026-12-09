import { expect, test, vi } from "vitest";
import { botToolDefinitions } from "@/application/use-cases/assistant/bot-tools";
import type { ModelRequest } from "./model-provider";
import { OpenAIAssistant } from "./openai-assistant";

const request: ModelRequest = {
  messages: [{ role: "system", content: "Gestiona citas." }, { role: "user", content: "Quiero agendar" }],
  tools: botToolDefinitions(),
  withTools: true,
};

test("Luna usa Chat Completions con herramientas y un presupuesto de 500 tokens", async () => {
  const tool = { id: "call_1", function: { name: "listar_catalogo_y_mis_citas", arguments: "{}" } };
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [tool] } }],
  }));
  const result = await new OpenAIAssistant("test", undefined, fetchImpl).complete(request);
  const [url, options] = fetchImpl.mock.calls[0];
  expect(url).toBe("https://api.openai.com/v1/chat/completions");
  expect(options?.headers).toMatchObject({ Authorization: "Bearer test" });
  expect(JSON.parse(String(options?.body))).toEqual({
    model: "gpt-6-luna", messages: request.messages, temperature: 0.2, max_completion_tokens: 500,
    reasoning_effort: "none", tools: request.tools.map((definition) => ({ type: "function", function: definition })),
    tool_choice: "auto",
  });
  expect(result).toEqual({ content: null, tool_calls: [tool] });
});

test("un timeout de OpenAI se clasifica como recuperable", async () => {
  const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new DOMException("Timeout", "TimeoutError"));
  const timeout = vi.spyOn(AbortSignal, "timeout");
  try {
    await expect(new OpenAIAssistant("test", undefined, fetchImpl).complete(request)).rejects.toMatchObject({ canFallback: true });
    expect(timeout).toHaveBeenCalledWith(15_000);
  } finally {
    timeout.mockRestore();
  }
});
