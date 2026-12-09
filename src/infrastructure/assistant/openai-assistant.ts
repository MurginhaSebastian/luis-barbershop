import { z } from "zod";
import { fetchModelJson, ModelProviderError, type ModelAnswer, type ModelProvider, type ModelRequest } from "./model-provider";

export const DEFAULT_OPENAI_MODEL = "gpt-6-luna";
const CHAT_COMPLETIONS_URL = "https://api.openai.com/v1/chat/completions";

const responseSchema = z.object({
  choices: z.array(z.object({
    finish_reason: z.string().nullish(),
    message: z.object({
      content: z.string().nullish(),
      tool_calls: z.array(z.object({
        id: z.string(),
        function: z.object({ name: z.string(), arguments: z.string() }),
      })).nullish(),
    }),
  })).min(1),
});

export class OpenAIAssistant implements ModelProvider {
  readonly name = "openai";

  constructor(private readonly apiKey: string, private readonly model = DEFAULT_OPENAI_MODEL, private readonly fetchImpl = fetch) {}

  async complete(request: ModelRequest): Promise<ModelAnswer> {
    const { withTools, tools, signal } = request;
    const messages = request.messages.map((message) => message.role === "tool"
      ? { role: message.role, tool_call_id: message.tool_call_id, content: message.content }
      : message);
    const raw = await fetchModelJson(CHAT_COMPLETIONS_URL, this.name, {
      Authorization: "Bearer " + this.apiKey,
    }, {
      model: this.model,
      messages,
      temperature: 0.2,
      max_completion_tokens: 500,
      // Luna usa medium por defecto. Chat Completions solo admite sus herramientas con none.
      ...(/^gpt-6-luna(?:-|$)/.test(this.model) && { reasoning_effort: "none" }),
      ...(withTools && { tools: tools.map((definition) => ({ type: "function", function: definition })), tool_choice: "auto" }),
    }, this.fetchImpl, signal);
    const parsed = responseSchema.safeParse(raw);
    if (!parsed.success) throw new ModelProviderError("OpenAI devolvió un formato inesperado", true);
    const { message, finish_reason } = parsed.data.choices[0];
    if (finish_reason === "length" || (!message.tool_calls?.length && !message.content?.trim())) {
      throw new ModelProviderError("OpenAI no produjo una respuesta completa", true);
    }
    return message;
  }
}
