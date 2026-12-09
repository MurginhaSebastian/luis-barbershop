import type { botToolDefinitions } from "@/application/use-cases/assistant/bot-tools";

export interface ModelToolCall {
  id: string;
  function: { name: string; arguments?: string | null };
}

export type ModelMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content?: string; tool_calls?: (ModelToolCall & { type: "function" })[] }
  | { role: "tool"; tool_call_id: string; name: string; content: string };

export interface ModelRequest {
  messages: readonly ModelMessage[];
  tools: ReturnType<typeof botToolDefinitions>;
  withTools: boolean;
  signal?: AbortSignal;
}

export interface ModelAnswer {
  content?: string | null;
  tool_calls?: ModelToolCall[] | null;
}

export interface ModelProvider {
  name: string;
  complete(request: ModelRequest): Promise<ModelAnswer>;
}

export class ModelProviderError extends Error {
  constructor(message: string, readonly canFallback: boolean, options?: ErrorOptions) {
    super(message, options);
  }
}

export class ModelRateLimitError extends ModelProviderError {
  constructor(message: string, readonly retryMs: number | null) {
    super(message, true);
  }
}

export class ModelChainExhaustedError extends ModelProviderError {
  constructor(cause: unknown) {
    super("No hay un proveedor de IA disponible", true, { cause });
  }
}

export const MODEL_TIMEOUT_MS = 15_000;

export async function fetchModelJson(
  url: string,
  provider: string,
  headers: Record<string, string>,
  body: object,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<unknown> {
  const timeout = AbortSignal.timeout(MODEL_TIMEOUT_MS);
  const abort = signal ? AbortSignal.any([timeout, signal]) : timeout;
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: abort,
    });
    if (!response.ok) {
      const { status } = response;
      throw new ModelProviderError(provider + " HTTP " + status, status === 429 || status >= 500);
    }
    return await response.json();
  } catch (error) {
    if (error instanceof ModelProviderError) throw error;
    throw new ModelProviderError(provider + " no devolvió una respuesta válida", true, { cause: error });
  }
}
