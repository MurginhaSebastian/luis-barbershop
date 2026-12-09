import { z } from "zod";
import { isBotTool } from "@/application/use-cases/assistant/bot-tools";
import { ConversationAssistant, type ConversationAssistantDeps } from "./conversation-assistant";
import { ModelProviderError, ModelRateLimitError, type ModelAnswer, type ModelMessage, type ModelProvider, type ModelRequest } from "./model-provider";

export { BUSY_HANDOFF_REPLY, RATE_LIMIT_REPLY, contextBlock, systemPrompt } from "./conversation-assistant";

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
/** llama-3.3-70b-versatile se retiró el 16-ago-2026 (salvo contratos empresariales); este es su reemplazo. */
export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";
/** Respaldo ante 429/5xx del principal: otro cupo de tokens por minuto en Groq. */
export const FALLBACK_GROQ_MODEL = "openai/gpt-oss-20b";
/** En gpt-oss el razonamiento cuenta contra este tope. */
const MAX_OUTPUT_TOKENS = 300;
/** Tiempo total para todas las rondas: el webhook no puede quedarse colgado. */
const TIMEOUT_MS = 12_000;
/** Ante un 429 breve se espera y se reintenta el principal si luego quedan al menos 6 s del plazo. */
const MAX_RETRY_WAIT_MS = 4_000;
const MIN_LEFT_AFTER_WAIT_MS = 6_000;

interface GroqModelOptions {
  apiKey: string;
  model: string;
  fallbackModel?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export type GroqAssistantDeps = Omit<ConversationAssistantDeps, "startModelTurn"> & GroqModelOptions;

export class GroqAssistant extends ConversationAssistant {
  constructor(deps: GroqAssistantDeps) {
    super({ ...deps, startModelTurn: () => new GroqModel(deps) });
  }
}

export class GroqModel implements ModelProvider {
  readonly name = "groq";
  private readonly timeout = AbortSignal.timeout(TIMEOUT_MS);
  private readonly run: { model: string; deadline: number };

  constructor(private readonly deps: GroqModelOptions) {
    this.run = { model: deps.model, deadline: Date.now() + TIMEOUT_MS };
  }

  complete(request: ModelRequest): Promise<ModelAnswer> {
    const signal = request.signal ? AbortSignal.any([request.signal, this.timeout]) : this.timeout;
    return this.completeGroq(request.messages, request.withTools, signal, this.run, request.tools);
  }

  private async post(model: string, messages: readonly ModelMessage[], withTools: boolean, signal: AbortSignal, tools: ModelRequest["tools"]): Promise<Response> {
    try {
      return await (this.deps.fetchImpl ?? fetch)(GROQ_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.deps.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.1,
          max_completion_tokens: MAX_OUTPUT_TOKENS,
          // Menos tokens de razonamiento: el límite gratis es por tokens/minuto.
          ...(model.startsWith("openai/gpt-oss") && { reasoning_effort: "low" }),
          ...(withTools && { tools: tools.map((definition) => ({ type: "function", function: definition })), tool_choice: "auto" }),
        }),
        signal,
      });
    } catch (error) {
      throw new ModelProviderError("Groq no respondió", true, { cause: error });
    }
  }

  private async completeGroq(messages: readonly ModelMessage[], withTools: boolean, signal: AbortSignal, run: { model: string; deadline: number }, tools: ModelRequest["tools"]) {
    let response = await this.post(run.model, messages, withTools, signal, tools);
    let rateLimitWait = response.status === 429 ? retryAfterMs(response.headers) : null;
    if (rateLimitWait !== null && rateLimitWait <= MAX_RETRY_WAIT_MS && run.deadline - Date.now() - rateLimitWait >= MIN_LEFT_AFTER_WAIT_MS) {
      console.warn(`asistente de IA: Groq 429 en ${run.model}; espera ${rateLimitWait} ms y reintenta`);
      await (this.deps.sleep ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms))))(rateLimitWait);
      response = await this.post(run.model, messages, withTools, signal, tools);
      if (response.status === 429) rateLimitWait = retryAfterMs(response.headers) ?? rateLimitWait;
    }
    const backup = this.deps.fallbackModel;
    // 429 (límite) o 5xx: una sola vez con el modelo de respaldo, dentro del mismo plazo.
    if ((response.status === 429 || response.status >= 500) && backup && backup !== run.model) {
      console.warn(`asistente de IA: Groq ${response.status} en ${run.model}; se usa ${backup}`);
      run.model = backup;
      response = await this.post(backup, messages, withTools, signal, tools);
      if (response.status === 429) rateLimitWait = retryAfterMs(response.headers) ?? rateLimitWait;
    }
    // gpt-oss a veces corrompe el nombre de la herramienta ("cancelar_cita<|channel|>commentary"): Groq da 400 con lo que quiso llamar.
    if (response.status === 400 && withTools) {
      const body = await response.text();
      const recovered = recoverToolCall(body);
      if (!recovered) throw new ModelProviderError("Groq HTTP 400", false);
      console.warn(`asistente de IA: herramienta recuperada de tool_use_failed: ${recovered.function.name}`);
      return { content: null, tool_calls: [recovered] };
    }
    // La cadena exterior decide si prueba con otro proveedor.
    if (!response.ok) {
      const detail = "Groq HTTP " + response.status;
      if (response.status === 429) throw new ModelRateLimitError(detail, rateLimitWait);
      throw new ModelProviderError(detail, response.status >= 500);
    }
    const raw: unknown = await response.json().catch(() => null);
    const parsed = completion.safeParse(raw);
    if (!parsed.success) throw new ModelProviderError("Groq devolvió una respuesta inesperada", true);
    const usage = parsed.data.usage;
    if (usage) {
      console.info(
        `asistente de IA: uso ${run.model} entrada=${usage.prompt_tokens ?? "?"} cacheados=${usage.prompt_tokens_details?.cached_tokens ?? 0} salida=${usage.completion_tokens ?? "?"}`,
      );
    }
    const choice = parsed.data.choices[0];
    // Cortada por el tope (el razonamiento se comió los tokens): el texto, si lo hay, sale truncado o con relleno; cae al rescate o al aviso amable.
    if (choice.finish_reason === "length" && !choice.message.tool_calls?.length) {
      throw new ModelProviderError("respuesta cortada por max_completion_tokens", true);
    }
    return choice.message;
  }
}

const completion = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        message: z.object({
          content: z.string().nullish(),
          tool_calls: z
            .array(z.object({ id: z.string(), function: z.object({ name: z.string(), arguments: z.string().nullish() }) }))
            .nullish(),
        }),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().nullish(),
      completion_tokens: z.number().nullish(),
      prompt_tokens_details: z.object({ cached_tokens: z.number().nullish() }).nullish(),
    })
    .nullish(),
});

/** Segundos de espera que pide Groq: `retry-after` o, si no, `x-ratelimit-reset-tokens` ("2.5s", "1m3s", "400ms"). */
export function retryAfterMs(headers: Headers): number | null {
  const seconds = Number(headers.get("retry-after"));
  if (headers.get("retry-after") && Number.isFinite(seconds)) return seconds * 1000;
  const reset = headers.get("x-ratelimit-reset-tokens")?.match(/^(?:(\d+)m(?!s))?(?:(\d+(?:\.\d+)?)s)?(?:(\d+(?:\.\d+)?)ms)?$/);
  if (!reset || !reset[0]) return null;
  return Math.ceil(Number(reset[1] ?? 0) * 60_000 + Number(reset[2] ?? 0) * 1000 + Number(reset[3] ?? 0));
}

const toolUseFailed = z.object({ error: z.object({ code: z.literal("tool_use_failed"), failed_generation: z.string() }) });
const failedCall = z.object({ name: z.string(), arguments: z.union([z.string(), z.record(z.string(), z.unknown())]).optional() });

/**
 * Cuerpo 400 `tool_use_failed` de Groq: si `failed_generation` es una sola llamada JSON cuyo nombre, sin el sufijo
 * "<|channel|>…", es una herramienta conocida y sus argumentos son JSON, la devuelve como si el modelo la hubiera
 * pedido bien. El esquema de la herramienta lo valida luego BotToolExecutor. Si algo no cuadra, null.
 */
export function recoverToolCall(body: string): { id: string; function: { name: string; arguments: string } } | null {
  try {
    const failed = toolUseFailed.parse(JSON.parse(body)).error.failed_generation;
    const parsed: unknown = JSON.parse(failed);
    const call = failedCall.parse(Array.isArray(parsed) && parsed.length === 1 ? parsed[0] : parsed);
    const name = call.name.split("<|")[0].trim();
    if (!isBotTool(name)) return null;
    const args = typeof call.arguments === "string" ? call.arguments : JSON.stringify(call.arguments ?? {});
    if (args.trim()) JSON.parse(args);
    return { id: "call_recovered", function: { name, arguments: args } };
  } catch {
    return null;
  }
}
