import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CompletionProviderRegistry } from "./providers/completion-provider.registry.js";
import { LLM_PROVIDER } from "./interfaces/llm-provider.interface.js";
import { OpenAiLlmProvider } from "./providers/openai-llm.provider.js";
import { OpenRouterLlmProvider } from "./providers/openrouter-llm.provider.js";

@Module({
  providers: [
    OpenAiLlmProvider,
    OpenRouterLlmProvider,
    CompletionProviderRegistry,
    {
      provide: LLM_PROVIDER,
      useFactory: (
        configService: ConfigService,
        openAi: OpenAiLlmProvider,
        openRouter: OpenRouterLlmProvider,
      ) => {
        const providerType = configService
          .get<string>("LLM_PROVIDER", "openai")
          .trim()
          .toLowerCase();
        if (providerType === "openrouter") return openRouter;
        if (providerType === "openai") return openAi;
        throw new Error(
          "LLM_PROVIDER must be configured as either openai or openrouter",
        );
      },
      inject: [ConfigService, OpenAiLlmProvider, OpenRouterLlmProvider],
    },
  ],
  exports: [LLM_PROVIDER, CompletionProviderRegistry],
})
export class GatewayProvidersModule {}
