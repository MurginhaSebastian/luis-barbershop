import type { AiAssistantPort } from "@/application/ports/assistant";
import type { IMessagingService } from "@/application/ports/messaging";
import type { IConversationRepository } from "@/application/ports/repositories/conversation-repository";
import type { IBarberRepository } from "@/application/ports/repositories/barber-repository";
import type { ICustomerRepository } from "@/application/ports/repositories/customer-repository";
import type { AssistantPauseUseCase } from "@/application/use-cases/assistant/assistant-pause";
import type { ManagePushUseCase } from "@/application/use-cases/push/manage-push";
import type { IServiceRepository } from "@/application/ports/repositories/service-repository";
import type { IScheduleRepository } from "@/application/ports/repositories/schedule-repository";
import type { ISiteSettingsRepository } from "@/application/ports/repositories/site-settings-repository";
import type { BotToolExecutor } from "@/application/use-cases/assistant/bot-tool-executor";
import { AnthropicAssistant, DEFAULT_ANTHROPIC_MODEL } from "./anthropic-assistant";
import { ConversationAssistant, type ConversationAssistantDeps } from "./conversation-assistant";
import { DEFAULT_GROQ_MODEL, FALLBACK_GROQ_MODEL, GroqModel } from "./groq-assistant";
import type { ModelProvider } from "./model-provider";
import { DEFAULT_OPENAI_MODEL, OpenAIAssistant } from "./openai-assistant";
import { startProviderChain } from "./provider-chain";

export interface AssistantDeps {
  /** El asistente básico (código y palabras clave). */
  fallback: AiAssistantPort;
  tools: Pick<BotToolExecutor, "executeTool">;
  conversations: IConversationRepository;
  memory?: ConversationAssistantDeps["memory"];
  completedHistory?: ConversationAssistantDeps["completedHistory"];
  messaging: IMessagingService | null;
  siteSettings: ISiteSettingsRepository;
  services: IServiceRepository;
  barbers: IBarberRepository;
  schedule: Pick<IScheduleRepository, "findBusinessHours">;
  pause: Pick<AssistantPauseUseCase, "active" | "handoff">;
  push: Pick<ManagePushUseCase, "notifyHandoff" | "notifyRateLimit">;
  customers: Pick<ICustomerRepository, "findByPhone">;
  now: () => Date;
  /** Número del bot, para saber si comparte chat con Luis. */
  botNumber?: string | null;
}

type Environment = Record<string, string | undefined>;
type Provider = "anthropic" | "openai" | "groq";

const KEY_NAMES = { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY", groq: "GROQ_API_KEY" } as const;
const isProvider = (name: string): name is Provider => Object.hasOwn(KEY_NAMES, name);

function configuredProviders(env: Environment): Provider[] {
  const main = env.AI_PROVIDER?.trim() ?? "anthropic";
  if (!isProvider(main)) return [];
  const backup = env.AI_FALLBACK_PROVIDER?.trim() || "openai";
  return [...new Set([main, backup, "groq"])].filter(isProvider).filter((provider) => !!env[KEY_NAMES[provider]]?.trim());
}

export const aiAssistantEnabled = (env: Environment): boolean => configuredProviders(env).length > 0;

function providerFactory(provider: Provider, env: Environment): () => ModelProvider {
  const apiKey = env[KEY_NAMES[provider]]!.trim();
  const legacyModel = provider === env.AI_PROVIDER?.trim() ? env.AI_MODEL?.trim() : undefined;
  switch (provider) {
    case "anthropic":
      return () => new AnthropicAssistant(apiKey, env.ANTHROPIC_MODEL?.trim() || legacyModel || DEFAULT_ANTHROPIC_MODEL);
    case "openai":
      return () => new OpenAIAssistant(apiKey, env.OPENAI_MODEL?.trim() || legacyModel || DEFAULT_OPENAI_MODEL);
    case "groq":
      return () => new GroqModel({
        apiKey,
        model: env.GROQ_MODEL?.trim() || legacyModel || DEFAULT_GROQ_MODEL,
        fallbackModel: env.AI_FALLBACK_MODEL?.trim() || FALLBACK_GROQ_MODEL,
      });
  }
}

let warned = false;

export function selectAssistant(env: Environment, deps: AssistantDeps): AiAssistantPort {
  // Un valor explícitamente vacío sigue desactivando la IA.
  if (env.AI_PROVIDER?.trim() === "") return deps.fallback;
  const providers = configuredProviders(env);
  if (deps.messaging && providers.length) {
    const factories = providers.map((provider) => providerFactory(provider, env));
    return new ConversationAssistant({
      ...deps,
      messaging: deps.messaging,
      startModelTurn: () => startProviderChain(factories),
    });
  }
  if (!warned) {
    warned = true;
    console.warn("Asistente de WhatsApp sin proveedor de IA disponible; se usa el asistente básico.");
  }
  return deps.fallback;
}
