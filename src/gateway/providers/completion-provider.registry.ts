import { BadRequestException, Injectable } from "@nestjs/common";
import type {
  ICompletionProvider,
  ProviderModel,
} from "../interfaces/llm-provider.interface.js";
import { OpenAiLlmProvider } from "./openai-llm.provider.js";
import { OpenRouterLlmProvider } from "./openrouter-llm.provider.js";

export const COMPLETION_PROVIDER_NAMES = ["openai", "openrouter"] as const;
export type CompletionProviderName = (typeof COMPLETION_PROVIDER_NAMES)[number];

@Injectable()
// Registry for LLM providers
export class CompletionProviderRegistry {
  private readonly providers: ReadonlyMap<
    CompletionProviderName,
    ICompletionProvider
  >;

  constructor(
    private readonly openAi: OpenAiLlmProvider,
    private readonly openRouter: OpenRouterLlmProvider,
  ) {
    this.providers = new Map<CompletionProviderName, ICompletionProvider>([
      ["openai", this.openAi],
      ["openrouter", this.openRouter],
    ]);
  }

  get(provider: CompletionProviderName): ICompletionProvider {
    const implementation = this.providers.get(provider);
    if (!implementation) {
      throw new BadRequestException("Unsupported LLM provider");
    }
    return implementation;
  }

  async listModels(
    provider: CompletionProviderName,
    apiKey: string,
  ): Promise<ProviderModel[]> {
    return this.get(provider).listModels(apiKey);
  }
}

export function parseCompletionProvider(value: string): CompletionProviderName {
  const provider = COMPLETION_PROVIDER_NAMES.find((name) => name === value);
  if (provider) return provider;
  throw new BadRequestException("Provider must be openai or openrouter");
}
