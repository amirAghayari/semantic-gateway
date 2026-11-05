import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PinoLogger } from "nestjs-pino";
import {
  GATEWAY_REPOSITORY,
  type IGatewayRepository,
} from "./interfaces/gateway.repository.interface.js";
import {
  LLM_PROVIDER,
  type ILLMProvider,
} from "./interfaces/llm-provider.interface.js";
import {
  getCompletionSettings,
  getEmbeddingModel,
  getSystemPromptVersion,
} from "./gateway-models.config.js";
import type { CacheScope } from "./interfaces/gateway.repository.interface.js";
import type { GatewayIdentity } from "./api-key.guard.js";
import { fingerprintCacheContext, type CacheContext } from "./cache-context.js";
import { LlmProviderException } from "./errors/llm-provider.exception.js";
import { RedisService } from "../infrastructure/redis/redis.service.js";
import { createHash } from "crypto";

export interface GatewayResult {
  source: "cache" | "llm";
  similarity: number | null;
  response: string;
  latencyMs: number;
}

@Injectable()
export class GatewayService {
  private readonly similarityThreshold: number;
  private readonly embeddingModel: string;
  private readonly completionSettings: ReturnType<typeof getCompletionSettings>;
  private readonly storePrompts: boolean;

  constructor(
    @Inject(GATEWAY_REPOSITORY)
    private readonly gatewayRepository: IGatewayRepository,
    @Inject(LLM_PROVIDER)
    private readonly llmProvider: ILLMProvider,
    private readonly redisService: RedisService,
    configService: ConfigService,
    private readonly logger: PinoLogger,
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
  }

  async processRequest(
    prompt: string,
    identity: GatewayIdentity,
  ): Promise<GatewayResult> {
    const normalizedPrompt = prompt.trim();
    if (!normalizedPrompt) {
      throw new BadRequestException("Prompt cannot be empty");
    }

    const startedAt = performance.now();
    const scope = this.resolveCacheScope(identity);
    const cacheContext: CacheContext = {
      scope,
      embeddingModel: this.embeddingModel,
      completionModel: this.completionSettings.model,
      systemPromptVersion: getSystemPromptVersion(
        this.completionSettings.systemPrompt,
      ),
      generationParameters: {
        temperature: this.completionSettings.temperature,
        topP: this.completionSettings.topP,
      },
    };
    const persistedPrompt = this.storePrompts ? normalizedPrompt : null;

    const promptHash = createHash("sha256")
      .update(normalizedPrompt)
      .digest("hex");
    const contextFingerprint = fingerprintCacheContext(cacheContext);
    const hotCacheKey = `gw:hot:${contextFingerprint}:${promptHash}`;

    const hotCachedResponse = await this.redisService.get(hotCacheKey);
    if (hotCachedResponse !== null) {
      const latencyMs = this.elapsedMs(startedAt);
      this.logger.info({ latencyMs }, "Redis hot cache hit");

      await this.persistBestEffort("hot cache hit log", [
        [
          "write request log",
          () =>
            this.gatewayRepository.createRequestLog({
              apiKeyId: identity.apiKeyId,
              prompt: persistedPrompt,
              isCacheHit: true,
              similarity: 1.0,
              latencyMs,
            }),
        ],
      ]);

      return {
        source: "cache",
        similarity: 1.0,
        response: hotCachedResponse,
        latencyMs,
      };
    }

    let stage = "embedding_provider";

    try {
      const embedding =
        await this.llmProvider.generateEmbedding(normalizedPrompt);
      stage = "cache_lookup";
      const cached = await this.gatewayRepository.findSimilarCache(
        embedding,
        this.similarityThreshold,
        cacheContext,
      );

      if (cached) {
        const latencyMs = this.elapsedMs(startedAt);
        this.logger.info(
          { cacheId: cached.id, similarity: cached.similarity, latencyMs },
          "Semantic cache hit",
        );

        this.redisService
          .set(hotCacheKey, cached.response, 3600)
          .catch((error) => {
            this.logger.warn(
              { err: error, cacheId: cached.id, hotCacheKey },
              "Failed to write to Redis hot cache",
            );
          });

        await this.persistBestEffort("cache hit", [
          [
            "increment cache hit",
            () => this.gatewayRepository.incrementHitCount(cached.id),
          ],
          [
            "write request log",
            () =>
              this.gatewayRepository.createRequestLog({
                apiKeyId: identity.apiKeyId,
                prompt: persistedPrompt,
                isCacheHit: true,
                similarity: cached.similarity,
                latencyMs,
              }),
          ],
        ]);

        return {
          source: "cache",
          similarity: cached.similarity,
          response: cached.response,
          latencyMs,
        };
      }

      stage = "completion_provider";
      return await this.handleCacheMiss({
        prompt: normalizedPrompt,
        persistedPrompt,
        identity,
        embedding,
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

      await this.persistBestEffort("failed request log", [
        [
          "write failure request log",
          () =>
            this.gatewayRepository.createRequestLog({
              apiKeyId: identity.apiKeyId,
              prompt: persistedPrompt,
              isCacheHit: false,
              similarity: null,
              latencyMs: this.elapsedMs(startedAt),
              completionModel:
                stage === "completion_provider"
                  ? this.completionSettings.model
                  : undefined,
              errorStage: stage,
              errorCode: failure.errorCode,
              errorType: failure.errorType,
              statusCode: failure.statusCode,
            }),
        ],
      ]);
      throw error;
    }
  }

  private elapsedMs(startedAt: number): number {
    return Math.max(0, Math.round(performance.now() - startedAt));
  }

  /**
   * Cache-miss seam: future request coalescing should wrap this operation,
   * re-check the scoped cache after acquiring its lock, then release in finally.
   */
  private async handleCacheMiss(input: {
    prompt: string;
    persistedPrompt: string | null;
    identity: GatewayIdentity;
    embedding: number[];
    cacheContext: CacheContext;
    startedAt: number;
    hotCacheKey: string;
  }): Promise<GatewayResult> {
    const completion = await this.llmProvider.chatCompletion(input.prompt, {
      systemPrompt: this.completionSettings.systemPrompt,
      temperature: input.cacheContext.generationParameters
        .temperature as number,
      topP: input.cacheContext.generationParameters.topP as number,
    });
    const latencyMs = this.elapsedMs(input.startedAt);
    this.logger.info(
      {
        latencyMs,
        promptTokens: completion.promptTokens,
        completionTokens: completion.completionTokens,
      },
      "LLM response generated",
    );

    this.redisService
      .set(input.hotCacheKey, completion.content, 3600)
      .catch(() => {});

    await this.persistBestEffort("cache miss", [
      [
        "save semantic cache",
        () =>
          this.gatewayRepository.saveToCache({
            prompt: input.persistedPrompt,
            response: completion.content,
            embedding: input.embedding,
            context: input.cacheContext,
          }),
      ],
      [
        "write request log",
        () =>
          this.gatewayRepository.createRequestLog({
            apiKeyId: input.identity.apiKeyId,
            prompt: input.persistedPrompt,
            isCacheHit: false,
            similarity: null,
            latencyMs,
            promptTokens: completion.promptTokens,
            completionTokens: completion.completionTokens,
            completionModel: this.completionSettings.model,
          }),
      ],
    ]);

    return {
      source: "llm",
      similarity: null,
      response: completion.content,
      latencyMs,
    };
  }

  private resolveCacheScope(identity: GatewayIdentity): CacheScope {
    switch (identity.cacheScope) {
      case "private":
        return {
          type: "private",
          apiKeyId: identity.apiKeyId,
          tenantId: null,
        };
      case "tenant":
        if (!identity.tenantId) {
          throw new ForbiddenException(
            "This API key is not assigned to a tenant",
          );
        }
        return { type: "tenant", apiKeyId: null, tenantId: identity.tenantId };
      case "global":
        return { type: "global", apiKeyId: null, tenantId: null };
      default:
        throw new ForbiddenException("This API key has an invalid cache scope");
    }
  }

  private classifyFailure(
    error: unknown,
    stage: string,
  ): {
    category: "http" | "network" | "provider" | "database" | "internal";
    errorCode: string;
    errorType: string;
    statusCode: number;
  } {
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
      statusCode = error.statusCode ?? (error.retryable ? 503 : 502);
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

  private async persistBestEffort(
    operation: string,
    tasks: Array<[name: string, task: () => Promise<unknown>]>,
  ): Promise<void> {
    const results = await Promise.allSettled(
      tasks.map(([, task]) => Promise.resolve().then(task)),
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
