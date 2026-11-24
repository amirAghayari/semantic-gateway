import {
  BadRequestException,
  BadGatewayException,
  GatewayTimeoutException,
  HttpException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PinoLogger } from "nestjs-pino";
import { createHash } from "node:crypto";
import {
  GATEWAY_REPOSITORY,
  type IGatewayRepository,
} from "../interfaces/gateway.repository.interface.js";
import {
  LLM_PROVIDER,
  type ICompletionProvider,
  type ILLMProvider,
} from "../interfaces/llm-provider.interface.js";
import {
  CompletionProviderRegistry,
  type CompletionProviderName,
  parseCompletionProvider,
} from "../providers/completion-provider.registry.js";
import {
  EMBEDDING_DIMENSIONS,
  getCompletionSettings,
  getEmbeddingModel,
} from "../config/gateway-models.config.js";
import type { GatewayIdentity } from "../guards/api-key.guard.js";
import type { CacheContext } from "../cache/cache-context.js";
import { LlmProviderException } from "../errors/llm-provider.exception.js";
import {
  HOT_CACHE,
  type IHotCache,
} from "../interfaces/hot-cache.interface.js";
import { CacheContextService } from "../cache/cache-context.service.js";
import { EmbeddingCacheService } from "../cache/embedding-cache.service.js";
import { RequestLogService } from "../logging/request-log.service.js";
import { GatewayRequestControlService } from "./gateway-request-control.service.js";
import { GatewayMetricsService } from "../metrics/gateway-metrics.service.js";
import { ModelPricingService } from "../cost/model-pricing.service.js";
import { ProviderCredentialsService } from "../../provider-credentials/services/provider-credentials.service.js";

export interface GatewayResult {
  source: "cache" | "llm";
  cacheType: "hot" | "semantic" | null;
  similarity: number | null;
  response: string;
  latencyMs: number;
}

// pgvector stores vector(1536); switching to a model with another dimension
// requires a migration and re-embedding, so warn loudly at boot.
const KNOWN_1536_DIMENSION_MODELS = new Set([
  "text-embedding-3-small",
  "text-embedding-ada-002",
  "openai/text-embedding-3-small",
  "openai/text-embedding-ada-002",
]);

@Injectable()
export class GatewayService {
  private readonly similarityThreshold: number;
  private readonly embeddingModel: string;
  private readonly completionSettings: ReturnType<typeof getCompletionSettings>;
  private readonly storePrompts: boolean;
  private readonly hotCacheTtlSeconds: number;

  constructor(
    @Inject(GATEWAY_REPOSITORY)
    private readonly gatewayRepository: IGatewayRepository,
    @Inject(LLM_PROVIDER)
    private readonly llmProvider: ILLMProvider,
    @Inject(HOT_CACHE) private readonly hotCache: IHotCache,
    configService: ConfigService,
    private readonly logger: PinoLogger,
    private readonly cacheContextService: CacheContextService,
    private readonly embeddingCache: EmbeddingCacheService,
    private readonly requestLogService: RequestLogService,
    private readonly requestControl: GatewayRequestControlService,
    private readonly metrics: GatewayMetricsService,
    private readonly pricing: ModelPricingService,
    private readonly providers: CompletionProviderRegistry,
    private readonly providerCredentials: ProviderCredentialsService,
  ) {
    this.logger.setContext(GatewayService.name);

    const thresholdValue = configService.get<string | number>(
      "SEMANTIC_THRESHOLD",
      0.92,
    );
    this.similarityThreshold = Number(thresholdValue);
    if (
      !Number.isFinite(this.similarityThreshold) ||
      this.similarityThreshold < 0 ||
      this.similarityThreshold > 1
    ) {
      throw new Error("SEMANTIC_THRESHOLD must be a number between 0 and 1");
    }

    this.embeddingModel = getEmbeddingModel(configService);
    if (!KNOWN_1536_DIMENSION_MODELS.has(this.embeddingModel)) {
      this.logger.warn(
        {
          embeddingModel: this.embeddingModel,
          dimensions: EMBEDDING_DIMENSIONS,
        },
        "Configured embedding model is not in the known 1536-dimension list; the semantic_cache vector column and EMBEDDING_DIMENSIONS must be migrated together before using a model with a different size",
      );
    }
    this.completionSettings = getCompletionSettings(configService);

    const storePrompts = configService.get<string | boolean>(
      "STORE_PROMPTS",
      "false",
    );
    if (
      storePrompts !== true &&
      storePrompts !== false &&
      storePrompts !== "true" &&
      storePrompts !== "false"
    ) {
      throw new Error("STORE_PROMPTS must be true or false");
    }
    this.storePrompts = storePrompts === true || storePrompts === "true";

    const hotCacheTtl = Number(
      configService.get<string | number>("HOT_CACHE_TTL_SECONDS", 3600),
    );
    this.hotCacheTtlSeconds =
      Number.isSafeInteger(hotCacheTtl) && hotCacheTtl > 0 ? hotCacheTtl : 3600;
  }

  async processRequest(
    prompt: string,
    identity: GatewayIdentity,
    selection: {
      provider?: CompletionProviderName;
      model?: string;
    } = {},
  ): Promise<GatewayResult> {
    const normalizedPrompt = prompt.trim();
    if (!normalizedPrompt) {
      throw new BadRequestException("Prompt cannot be empty");
    }
    if (selection.model && !selection.provider) {
      throw new BadRequestException(
        "Provider must be specified when selecting a model",
      );
    }

    const startedAt = performance.now();
    // Hash the exact text that is sent to the embedding provider so cache keys
    // and cached vectors cannot drift apart on whitespace normalisation.
    const embeddingInput = this.normalizeForEmbedding(normalizedPrompt);
    const promptHash = this.hashPrompt(embeddingInput);

    try {
      const result = await this.dispatchRequest({
        normalizedPrompt,
        embeddingInput,
        promptHash,
        identity,
        selection,
        startedAt,
      });
      this.metrics.recordSuccess(result, this.elapsedMs(startedAt));
      return result;
    } catch (error) {
      // Includes failures before the provider call (missing credentials,
      // unsupported model selection) so metrics do not under-report.
      this.metrics.recordFailure(this.elapsedMs(startedAt));
      throw error;
    }
  }

  private async dispatchRequest(input: {
    normalizedPrompt: string;
    embeddingInput: string;
    promptHash: string;
    identity: GatewayIdentity;
    selection: { provider?: CompletionProviderName; model?: string };
    startedAt: number;
  }): Promise<GatewayResult> {
    const {
      normalizedPrompt,
      embeddingInput,
      promptHash,
      identity,
      selection,
      startedAt,
    } = input;

    const completionProviderName =
      selection.provider ??
      parseCompletionProvider(this.llmProvider.providerName);
    const completionProvider = this.providers.get(completionProviderName);
    const userCredential = selection.provider
      ? await this.providerCredentials.resolveForGateway(
          identity.tenantId,
          identity.userId,
          selection.provider,
        )
      : null;
    const selectedModel = selection.model ?? userCredential?.model;
    if (selection.provider && !selectedModel) {
      throw new BadRequestException(
        "Select a model or configure a default model for this provider",
      );
    }
    const completionModel = selectedModel ?? this.completionSettings.model;
    const cacheContext: CacheContext = this.cacheContextService.create({
      identity,
      embeddingModel: this.embeddingModel,
      completionProvider: completionProviderName,
      completionCredential:
        userCredential?.cacheIdentity ?? `system:${completionProviderName}`,
      completionModel,
      systemPrompt: this.completionSettings.systemPrompt,
      generationParameters: {
        temperature: this.completionSettings.temperature,
        topP: this.completionSettings.topP,
        maxTokens: this.completionSettings.maxTokens,
      },
    });
    const persistedPrompt = this.storePrompts ? normalizedPrompt : null;

    // Include both prompt and generation context so responses from different models,
    // scopes, or settings can never collide in Redis.
    const hotCacheKey = this.cacheContextService.hotKey(
      cacheContext,
      embeddingInput,
    );

    return this.requestControl.execute<GatewayResult>(
      identity.apiKeyId,
      `gw:singleflight:${hotCacheKey}`,
      // Check the hot cache for a cached response
      () => this.readHotCache(hotCacheKey),
      // Map the cached response to a GatewayResult if found
      async (response) => {
        const latencyMs = this.elapsedMs(startedAt);
        this.logger.info({ latencyMs }, "Redis hot cache hit");
        void this.persistBestEffort("hot cache hit log", [
          [
            "write request log",
            () =>
              this.requestLogService.write({
                apiKeyId: identity.apiKeyId,
                tenantId: identity.tenantId,
                prompt: persistedPrompt,
                promptHash,
                isCacheHit: true,
                similarity: null,
                cacheId: null,
                latencyMs,
              }),
          ],
        ]);
        return {
          source: "cache",
          cacheType: "hot",
          similarity: null,
          response,
          latencyMs,
        };
      },
      async () => {
        // Keep the current stage for accurate error classification and logging
        // if any provider or persistence operation fails.
        let stage = "cache_lookup";

        try {
          // Check the semantic cache first; if a hit is found, return it immediately without calling the embedding or completion providers.
          const exact = await this.gatewayRepository.findExactCache(
            promptHash,
            cacheContext,
          );
          if (exact) {
            return await this.handleCacheHit({
              cached: exact,
              promptHash,
              persistedPrompt,
              identity,
              hotCacheKey,
              startedAt,
            });
          }

          stage = "embedding_provider";
          // Generate the embedding vector for the prompt, using a short-lived Redis cache to avoid repeated calls for the same prompt.
          const embedding = await this.embeddingCache.getOrGenerate(
            this.embeddingModel,
            promptHash,
            EMBEDDING_DIMENSIONS,
            () => this.llmProvider.generateEmbedding(embeddingInput),
          );
          if (embedding.length !== EMBEDDING_DIMENSIONS) {
            throw new LlmProviderException(
              `Embedding provider returned ${embedding.length} dimensions; expected ${EMBEDDING_DIMENSIONS}`,
              this.llmProvider.providerName,
            );
          }

          stage = "cache_lookup";
          //         Check the semantic cache again using the generated embedding vector, in case another request has already stored a similar response while this request was generating the embedding.
          const cached = await this.gatewayRepository.findSimilarCache(
            embedding,
            this.similarityThreshold,
            cacheContext,
          );
          if (cached) {
            return await this.handleCacheHit({
              cached,
              promptHash,
              persistedPrompt,
              identity,
              hotCacheKey,
              startedAt,
            });
          }

          stage = "completion_provider";
          // No cache hit was found; call the completion provider to generate a new response, then store it in the semantic cache and return it.
          return await this.handleCacheMiss({
            prompt: normalizedPrompt,
            persistedPrompt,
            promptHash,
            identity,
            embedding,
            completionProvider,
            completionProviderName,
            completionApiKey: userCredential?.apiKey,
            completionModel,
            cacheContext,
            startedAt,
            hotCacheKey,
          });
        } catch (error) {
          const failure = this.classifyFailure(error, stage);
          this.logger.error(
            {
              err: error,
              stage,
              category: failure.category,
              errorCode: failure.errorCode,
              statusCode: failure.statusCode,
              latencyMs: this.elapsedMs(startedAt),
            },
            "Gateway request failed at stage",
          );

          void this.persistBestEffort("failed request log", [
            [
              "write failure request log",
              () =>
                this.requestLogService.write({
                  apiKeyId: identity.apiKeyId,
                  tenantId: identity.tenantId,
                  prompt: persistedPrompt,
                  promptHash,
                  isCacheHit: false,
                  similarity: null,
                  cacheId: null,
                  latencyMs: this.elapsedMs(startedAt),
                  provider:
                    stage === "completion_provider"
                      ? completionProviderName
                      : this.llmProvider.providerName,
                  completionModel:
                    stage === "completion_provider"
                      ? completionModel
                      : undefined,
                  errorStage: stage,
                  errorCode: failure.errorCode,
                  errorType: failure.errorType,
                  statusCode: failure.statusCode,
                }),
            ],
          ]);
          throw this.toPublicException(error);
        }
      },
    );
  }

  private async readHotCache(key: string): Promise<string | null> {
    try {
      return await this.hotCache.get(key);
    } catch (error) {
      this.logger.warn(
        { err: error, hotCacheKey: key },
        "Hot cache read failed; continuing without hot cache",
      );
      return null;
    }
  }

  private elapsedMs(startedAt: number): number {
    return Math.max(0, Math.round(performance.now() - startedAt));
  }

  private hashPrompt(prompt: string): string {
    return createHash("sha256").update(prompt).digest("hex");
  }

  private normalizeForEmbedding(prompt: string): string {
    // Normalize line endings to Unix style and replace newlines with spaces to avoid embedding drift due to formatting differences.
    return prompt.replace(/\r\n?/g, "\n").replace(/\n/g, " ");
  }

  // Handle a cache hit by returning the cached response and updating metrics.
  private async handleCacheHit(input: {
    cached: { id: string; response: string; similarity: number };
    promptHash: string;
    persistedPrompt: string | null;
    identity: GatewayIdentity;
    hotCacheKey: string;
    startedAt: number;
  }): Promise<GatewayResult> {
    const latencyMs = this.elapsedMs(input.startedAt);
    this.logger.info(
      {
        cacheId: input.cached.id,
        similarity: input.cached.similarity,
        latencyMs,
      },
      "Semantic cache hit",
    );

    await this.hotCache
      .set(input.hotCacheKey, input.cached.response, this.hotCacheTtlSeconds)
      .catch((error) => {
        this.logger.warn(
          {
            err: error,
            cacheId: input.cached.id,
            hotCacheKey: input.hotCacheKey,
          },
          "Failed to write to Redis hot cache",
        );
      });

    // Cache bookkeeping must not turn a successful cache hit into a failed request.
    void this.persistBestEffort("cache hit", [
      [
        "increment cache hit",
        () => this.gatewayRepository.incrementHitCount(input.cached.id),
      ],
      [
        "write request log",
        () =>
          this.requestLogService.write({
            apiKeyId: input.identity.apiKeyId,
            tenantId: input.identity.tenantId,
            prompt: input.persistedPrompt,
            promptHash: input.promptHash,
            isCacheHit: true,
            similarity: input.cached.similarity,
            cacheId: input.cached.id,
            latencyMs,
          }),
      ],
    ]);

    return {
      source: "cache",
      cacheType: "semantic",
      similarity: input.cached.similarity,
      response: input.cached.response,
      latencyMs,
    };
  }

  // Handle a cache miss by calling the completion provider, recording metrics, and storing the result in the semantic cache and hot cache if appropriate.
  private async handleCacheMiss(input: {
    prompt: string;
    persistedPrompt: string | null;
    promptHash: string;
    identity: GatewayIdentity;
    embedding: number[];
    completionProvider: ICompletionProvider;
    completionProviderName: string;
    completionApiKey?: string;
    completionModel: string;
    cacheContext: CacheContext;
    startedAt: number;
    hotCacheKey: string;
  }): Promise<GatewayResult> {
    // This is the only path that calls the completion model; token usage and
    // estimated cost are therefore recorded only for actual provider calls.
    const completion = await input.completionProvider.chatCompletion(
      input.prompt,
      {
        systemPrompt: this.completionSettings.systemPrompt,
        temperature: input.cacheContext.generationParameters
          .temperature as number,
        topP: input.cacheContext.generationParameters.topP as number,
        maxTokens: input.cacheContext.generationParameters.maxTokens as number,
        model: input.completionModel,
        apiKey: input.completionApiKey,
      },
    );
    this.metrics.recordProviderUsage(
      completion.promptTokens,
      completion.completionTokens,
    );
    const latencyMs = this.elapsedMs(input.startedAt);
    const costUsd = this.pricing.estimate(
      input.completionModel,
      completion.promptTokens,
      completion.completionTokens,
    );
    this.logger.info(
      {
        latencyMs,
        promptTokens: completion.promptTokens,
        completionTokens: completion.completionTokens,
        finishReason: completion.finishReason,
        costUsd,
      },
      "LLM response generated",
    );

    // Truncated, filtered or empty completions must never be replayed to other
    // requests, not even through the short-lived Redis hot cache.
    const contentIsUsable = completion.content.trim().length > 0;
    const shouldCache =
      contentIsUsable &&
      (completion.finishReason === null ||
        completion.finishReason === "stop" ||
        completion.finishReason === "end_turn");

    if (shouldCache) {
      await this.hotCache
        .set(input.hotCacheKey, completion.content, this.hotCacheTtlSeconds)
        .catch((error) =>
          this.logger.warn(
            { err: error, hotCacheKey: input.hotCacheKey },
            "Hot cache write failed",
          ),
        );
    }

    const tasks: Array<[string, () => Promise<unknown>]> = [
      [
        "write request log",
        () =>
          this.requestLogService.write({
            apiKeyId: input.identity.apiKeyId,
            tenantId: input.identity.tenantId,
            prompt: input.persistedPrompt,
            promptHash: input.promptHash,
            isCacheHit: false,
            similarity: null,
            cacheId: null,
            latencyMs,
            provider: input.completionProviderName,
            promptTokens: completion.promptTokens,
            completionTokens: completion.completionTokens,
            completionModel: input.completionModel,
            finishReason: completion.finishReason,
            costUsd,
          }),
      ],
    ];

    if (shouldCache) {
      tasks.push([
        "save semantic cache",
        () =>
          this.gatewayRepository.saveToCache({
            prompt: input.persistedPrompt,
            promptHash: input.promptHash,
            response: completion.content,
            embedding: input.embedding,
            context: input.cacheContext,
          }),
      ]);
    } else {
      this.logger.warn(
        {
          finishReason: completion.finishReason,
          promptHash: input.promptHash,
        },
        "Response was not cached because it was empty or the provider did not finish normally",
      );
    }

    void this.persistBestEffort("cache miss", tasks);

    return {
      source: "llm",
      cacheType: null,
      similarity: null,
      response: completion.content,
      latencyMs,
    };
  }

  // Classify the error for metrics and logging, preserving the original error for debugging. The classification is used to determine the HTTP status code and error category for reporting.
  private classifyFailure(
    error: unknown,
    stage: string,
  ): {
    category: "http" | "network" | "provider" | "database" | "internal";
    errorCode: string;
    errorType: string;
    statusCode: number;
  } {
    // Preserve framework HTTP errors, distinguish known provider/network/database
    // failures, and use the active stage as a fallback for less specific errors.
    const errorType =
      error instanceof Error ? error.constructor.name : typeof error;
    let category: "http" | "network" | "provider" | "database" | "internal" =
      "internal";
    let statusCode = 500;

    if (error instanceof HttpException) {
      category = "http";
      statusCode = error.getStatus();
    } else if (error instanceof LlmProviderException) {
      category = "provider";
      statusCode =
        error.statusCode === 408 || error.statusCode === 504
          ? 504
          : error.retryable
            ? 503
            : 502;
    } else if (error instanceof TypeError) {
      category = "network";
      statusCode = 502;
    } else if (/Prisma|Database/i.test(errorType)) {
      category = "database";
    } else if (stage.endsWith("_provider")) {
      category = "provider";
      statusCode = 502;
    } else if (stage === "cache_lookup") {
      category = "database";
    }

    return {
      category,
      errorCode: `${stage.toUpperCase()}_${category.toUpperCase()}_ERROR`,
      errorType: errorType.slice(0, 100),
      statusCode,
    };
  }

  // Convert internal errors to public-facing HTTP exceptions without leaking provider text or stack traces. The original error is logged for debugging.
  private toPublicException(error: unknown): unknown {
    if (error instanceof HttpException) return error;
    if (error instanceof LlmProviderException) {
      // Client-side provider errors (bad model, missing resource) are not
      // gateway outages; surface them as 400 without leaking provider text.
      if (
        error.statusCode === 400 ||
        error.statusCode === 404 ||
        error.statusCode === 422
      ) {
        return new BadRequestException(
          "The LLM provider rejected the request parameters",
        );
      }
      if (error.statusCode === 408 || error.statusCode === 504) {
        return new GatewayTimeoutException("The LLM provider timed out");
      }
      return error.retryable
        ? new ServiceUnavailableException(
            "LLM provider is temporarily unavailable",
          )
        : new BadGatewayException("LLM provider request failed");
    }
    return error;
  }

  // Run a set of independent side effects and log any failures without throwing.
  private async persistBestEffort(
    operation: string,
    tasks: Array<[name: string, task: () => Promise<unknown>]>,
  ): Promise<void> {
    // Run independent side effects together and report failures individually;
    // logs/cache bookkeeping should not change the user-facing result.
    const results = await Promise.allSettled(
      tasks.map(([, task]) => {
        try {
          return Promise.resolve(task());
        } catch (error) {
          return Promise.reject(error);
        }
      }),
    );
    results.forEach((result, index) => {
      if (result.status === "rejected") {
        this.logger.warn(
          { err: result.reason, task: tasks[index][0], operation },
          "Non-critical gateway persistence failed",
        );
      }
    });
  }
}
