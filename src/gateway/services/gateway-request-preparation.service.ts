import { BadRequestException, Injectable } from "@nestjs/common";
import type { GatewayIdentity } from "../guards/api-key.guard.js";
import type { CacheContext } from "../cache/cache-context.js";
import { CacheContextService } from "../cache/cache-context.service.js";
import {
  CompletionProviderRegistry,
  type CompletionProviderName,
  parseCompletionProvider,
} from "../providers/completion-provider.registry.js";
import type {
  ICompletionProvider,
  ILLMProvider,
} from "../interfaces/llm-provider.interface.js";
import { ProviderCredentialsService } from "../../provider-credentials/services/provider-credentials.service.js";

export interface PreparedGatewayRequest {
  completionProvider: ICompletionProvider;
  completionProviderName: CompletionProviderName;
  completionApiKey?: string;
  completionModel: string;
  cacheContext: CacheContext;
  hotCacheKey: string;
}

/** Resolves provider credentials and derives the request's cache identity. */
@Injectable()
export class GatewayRequestPreparationService {
  constructor(
    private readonly cacheContextService: CacheContextService,
    private readonly providers: CompletionProviderRegistry,
    private readonly providerCredentials: ProviderCredentialsService,
  ) {}

  async prepare(input: {
    identity: GatewayIdentity;
    selection: { provider?: CompletionProviderName; model?: string };
    defaultProvider: ILLMProvider;
    defaultModel: string;
    embeddingModel: string;
    systemPrompt: string;
    generationParameters: CacheContext["generationParameters"];
    embeddingInput: string;
  }): Promise<PreparedGatewayRequest> {
    const completionProviderName =
      input.selection.provider ??
      parseCompletionProvider(input.defaultProvider.providerName);
    const completionProvider = this.providers.get(completionProviderName);
    const userCredential = input.selection.provider
      ? await this.providerCredentials.resolveForGateway(
          input.identity.tenantId,
          input.identity.userId,
          input.selection.provider,
        )
      : null;
    const selectedModel = input.selection.model ?? userCredential?.model;
    if (input.selection.provider && !selectedModel) {
      throw new BadRequestException(
        "Select a model or configure a default model for this provider",
      );
    }
    const completionModel = selectedModel ?? input.defaultModel;
    const cacheContext = this.cacheContextService.create({
      identity: input.identity,
      embeddingModel: input.embeddingModel,
      completionProvider: completionProviderName,
      completionCredential:
        userCredential?.cacheIdentity ?? `system:${completionProviderName}`,
      completionModel,
      systemPrompt: input.systemPrompt,
      generationParameters: input.generationParameters,
    });
    return {
      completionProvider,
      completionProviderName,
      completionApiKey: userCredential?.apiKey,
      completionModel,
      cacheContext,
      hotCacheKey: this.cacheContextService.hotKey(
        cacheContext,
        input.embeddingInput,
      ),
    };
  }
}
