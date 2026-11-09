import type { ConfigService } from "@nestjs/config";
import { createHash } from "node:crypto";

export const EMBEDDING_DIMENSIONS = 1536;

export interface CompletionSettings {
  model: string;
  systemPrompt: string;
  temperature: number;
  topP: number;
  maxTokens: number;
}

export function getEmbeddingModel(config: ConfigService): string {
  if (
    config.get<string>("LLM_PROVIDER", "openai").trim().toLowerCase() ===
    "openrouter"
  ) {
    return (
      config.get<string>("OPENROUTER_EMBEDDING_MODEL")?.trim() ||
      "openai/text-embedding-3-small"
    );
  }
  return (
    config.get<string>("EMBEDDING_MODEL")?.trim() || "text-embedding-3-small"
  );
}

export function getCompletionModel(config: ConfigService): string {
  if (
    config.get<string>("LLM_PROVIDER", "openai").trim().toLowerCase() ===
    "openrouter"
  ) {
    return (
      config.get<string>("OPENROUTER_COMPLETION_MODEL")?.trim() ||
      config.get<string>("OPENAI_COMPLETION_MODEL")?.trim() ||
      config.get<string>("OPENAI_CHAT_MODEL")?.trim() ||
      "gpt-4o-mini"
    );
  }
  return (
    config.get<string>("OPENAI_COMPLETION_MODEL")?.trim() ||
    config.get<string>("OPENAI_CHAT_MODEL")?.trim() ||
    "gpt-4o-mini"
  );
}

export function getCompletionSettings(
  config: ConfigService,
): CompletionSettings {
  const temperature = Number(
    config.get<string | number>("COMPLETION_TEMPERATURE", 0.2),
  );
  const topP = Number(config.get<string | number>("COMPLETION_TOP_P", 1));
  const maxTokens = Number(
    config.get<string | number>("COMPLETION_MAX_TOKENS", 1024),
  );

  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    throw new Error("COMPLETION_TEMPERATURE must be between 0 and 2");
  }
  if (!Number.isFinite(topP) || topP <= 0 || topP > 1) {
    throw new Error("COMPLETION_TOP_P must be greater than 0 and at most 1");
  }
  if (!Number.isSafeInteger(maxTokens) || maxTokens <= 0) {
    throw new Error("COMPLETION_MAX_TOKENS must be a positive safe integer");
  }

  return {
    model: getCompletionModel(config),
    systemPrompt: config.get<string>("SYSTEM_PROMPT", "").trim(),
    temperature,
    topP,
    maxTokens,
  };
}

export function getSystemPromptVersion(systemPrompt: string): string {
  return createHash("sha256").update(systemPrompt).digest("hex");
}
