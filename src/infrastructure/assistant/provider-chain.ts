import { MODEL_TIMEOUT_MS, ModelChainExhaustedError, ModelProviderError, type ModelProvider } from "./model-provider";

export function startProviderChain(factories: readonly (() => ModelProvider)[]): ModelProvider {
  let index = 0;
  let current: { model: ModelProvider; signal: AbortSignal } | undefined;
  return {
    name: "fallback",
    async complete(request) {
      let lastError: unknown;
      while (index < factories.length) {
        current ??= { model: factories[index](), signal: AbortSignal.timeout(MODEL_TIMEOUT_MS) };
        try {
          return await current.model.complete({ ...request, signal: current.signal });
        } catch (error) {
          if (!(error instanceof ModelProviderError) || !error.canFallback) throw error;
          lastError = error;
          console.warn("Proveedor de WhatsApp no disponible", { provider: current.model.name, error: error.message });
          index += 1;
          current = undefined;
        }
      }
      throw new ModelChainExhaustedError(lastError);
    },
  };
}
