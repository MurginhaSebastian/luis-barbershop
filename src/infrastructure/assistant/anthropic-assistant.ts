import { z } from "zod";
import { fetchModelJson, ModelProviderError, type ModelAnswer, type ModelProvider, type ModelRequest } from "./model-provider";

export const DEFAULT_ANTHROPIC_MODEL = "claude-haiku-5-5";
const MESSAGES_URL = "https://api.anthropic.com/v1/messages";

const toolInput = z.record(z.string(), z.unknown());
const messageResponse = z.object({
  content: z.array(z.object({ type: z.string() }).passthrough()),
  stop_reason: z.string(),
});
const toolUse = z.object({ id: z.string(), name: z.string(), input: toolInput });

type ClaudeBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content: string };

function convertMessages(messages: ModelRequest["messages"]) {
  const system: string[] = [];
  const conversation: { role: "user" | "assistant"; content: ClaudeBlock[] }[] = [];
  for (const message of messages) {
    if (message.role === "system") {
      system.push(message.content);
      continue;
    }
    if (message.role === "tool") {
      const block: ClaudeBlock = { type: "tool_result", tool_use_id: message.tool_call_id, content: message.content };
      const previous = conversation.at(-1);
      if (previous?.role === "user" && previous.content.every((item) => item.type === "tool_result")) previous.content.push(block);
      else conversation.push({ role: "user", content: [block] });
      continue;
    }
    const content: ClaudeBlock[] = message.content ? [{ type: "text", text: message.content }] : [];
    if (message.role === "assistant") {
      for (const call of message.tool_calls ?? []) {
        let input: Record<string, unknown> = {};
        try {
          input = toolInput.parse(JSON.parse(call.function.arguments?.trim() || "{}"));
        } catch {
          // Si otro proveedor produjo argumentos inválidos, el resultado conserva el error del ejecutor.
        }
        content.push({ type: "tool_use", id: call.id, name: call.function.name, input });
      }
    }
    if (content.length) conversation.push({ role: message.role, content });
  }
  return { system: system.join("\n\n"), messages: conversation };
}

export class AnthropicAssistant implements ModelProvider {
  readonly name = "anthropic";

  constructor(private readonly apiKey: string, private readonly model = DEFAULT_ANTHROPIC_MODEL, private readonly fetchImpl = fetch) {}

  async complete(request: ModelRequest): Promise<ModelAnswer> {
    const { withTools, tools, signal } = request;
    const raw = await fetchModelJson(MESSAGES_URL, this.name, {
      "x-api-key": this.apiKey, "anthropic-version": "2023-06-01",
    }, {
      model: this.model,
      max_tokens: 500,
      // Haiku 5.5 rechaza los parámetros de muestreo. Haiku 4.5 todavía admite temperature.
      ...(/^claude-haiku-4-5(?:-|$)/.test(this.model) && { temperature: 0.2 }),
      thinking: { type: "disabled" },
      ...convertMessages(request.messages),
      ...(tools.length && {
        tools: tools.map(({ name, description, parameters }) => ({ name, description, input_schema: parameters })),
        tool_choice: { type: withTools ? "auto" : "none" },
      }),
    }, this.fetchImpl, signal);
    const parsed = messageResponse.safeParse(raw);
    if (!parsed.success) throw new ModelProviderError("Anthropic devolvió un formato inesperado", true);
    const text: string[] = [];
    const calls: NonNullable<ModelAnswer["tool_calls"]> = [];
    for (const block of parsed.data.content) {
      if (block.type === "text" && typeof block.text === "string") text.push(block.text);
      if (block.type === "tool_use") {
        const tool = toolUse.safeParse(block);
        if (!tool.success) throw new ModelProviderError("Anthropic devolvió una llamada incompleta", true);
        const { id, name, input } = tool.data;
        calls.push({ id, function: { name, arguments: JSON.stringify(input) } });
      }
    }
    if (parsed.data.stop_reason === "max_tokens" || (!calls.length && !text.join("").trim())) {
      throw new ModelProviderError("Anthropic no produjo una respuesta completa", true);
    }
    return { content: text.join("\n") || null, tool_calls: calls };
  }
}
