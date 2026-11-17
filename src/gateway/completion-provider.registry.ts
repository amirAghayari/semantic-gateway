import { BadRequestException, Injectable } from "@nestjs/common";
import type {
  ICompletionProvider,
  ProviderModel,
} from "./interfaces/llm-provider.interface.js";
import { OpenAiLlmProvider } from "./providers/openai-llm.provider.js";
import { OpenRouterLlmProvider } from "./providers/openrouter-llm.provider.js";

export type CompletionProviderName = "openai" | "openrouter";

@Injectable()
export class CompletionProviderRegistry {
  constructor(
    private readonly openAi: OpenAiLlmProvider,
    private readonly openRouter: OpenRouterLlmProvider,
  ) {}

  get(provider: CompletionProviderName): ICompletionProvider {
    switch (provider) {
      case "openai":
        return this.openAi;
      case "openrouter":
        return this.openRouter;
      default:
        throw new BadRequestException("Unsupported LLM provider");
    }
  }

  async listModels(
    provider: CompletionProviderName,
    apiKey: string,
  ): Promise<ProviderModel[]> {
    return this.get(provider).listModels(apiKey);
  }
}

export function parseCompletionProvider(value: string): CompletionProviderName {
  if (value === "openai" || value === "openrouter") return value;
  throw new BadRequestException("Provider must be openai or openrouter");
}
