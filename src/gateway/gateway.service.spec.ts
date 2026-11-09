import { Test, TestingModule } from "@nestjs/testing";
import { jest } from "@jest/globals";
import { GatewayService } from "./gateway.service.js";
import {
  GATEWAY_REPOSITORY,
  type IGatewayRepository,
} from "./interfaces/gateway.repository.interface.js";
import { ConfigService } from "@nestjs/config";
import { PinoLogger } from "nestjs-pino";
import {
  LLM_PROVIDER,
  type ILLMProvider,
} from "./interfaces/llm-provider.interface.js";
import type { GatewayIdentity } from "./api-key.guard.js";
import { HOT_CACHE } from "./interfaces/hot-cache.interface.js";
import { CacheContextService } from "./cache/cache-context.service.js";
import { EmbeddingCacheService } from "./cache/embedding-cache.service.js";
import { RequestLogService } from "./logging/request-log.service.js";
import { LlmProviderException } from "./errors/llm-provider.exception.js";
import { ServiceUnavailableException } from "@nestjs/common";
import { GatewayRequestControlService } from "./gateway-request-control.service.js";
import { GatewayMetricsService } from "./metrics/gateway-metrics.service.js";
import { ModelPricingService } from "./cost/model-pricing.service.js";
import { REQUEST_LOG_REPOSITORY } from "./interfaces/request-log.repository.interface.js";

describe("GatewayService", () => {
  let service: GatewayService;
  let mockGatewayRepository: jest.Mocked<IGatewayRepository>;
  let mockLlmProvider: jest.Mocked<ILLMProvider>;
  let mockRequestLogRepository: { create: jest.Mock };

  beforeEach(async () => {
    mockGatewayRepository = {
      findSimilarCache: jest
        .fn<IGatewayRepository["findSimilarCache"]>()
        .mockResolvedValue(null),
      incrementHitCount: jest
        .fn<IGatewayRepository["incrementHitCount"]>()
        .mockResolvedValue(undefined),
      saveToCache: jest
        .fn<IGatewayRepository["saveToCache"]>()
        .mockResolvedValue(undefined),
    };

    const embedding = Array.from({ length: 1536 }, () => 0.1);
    mockLlmProvider = {
      providerName: "openai",
      generateEmbedding: jest
        .fn<ILLMProvider["generateEmbedding"]>()
        .mockResolvedValue(embedding),
      chatCompletion: jest
        .fn<ILLMProvider["chatCompletion"]>()
        .mockResolvedValue({
          content: "Mocked LLM Response",
          promptTokens: 10,
          completionTokens: 20,
          finishReason: "stop",
        }),
    };
    mockRequestLogRepository = {
      create: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GatewayService,
        { provide: GATEWAY_REPOSITORY, useValue: mockGatewayRepository },
        { provide: LLM_PROVIDER, useValue: mockLlmProvider },
        {
          provide: HOT_CACHE,
          useValue: { get: async () => null, set: async () => undefined },
        },
        CacheContextService,
        RequestLogService,
        {
          provide: REQUEST_LOG_REPOSITORY,
          useValue: mockRequestLogRepository,
        },
        {
          provide: EmbeddingCacheService,
          useValue: {
            getOrGenerate: (
              _model: string,
              _hash: string,
              _dimensions: number,
              generate: () => Promise<number[]>,
            ) => generate(),
          },
        },
        {
          provide: ModelPricingService,
          useValue: {
            estimate: jest.fn().mockReturnValue(0.0001),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string, defaultValue?: any) => {
              const config: Record<string, number | string> = {
                SEMANTIC_THRESHOLD: 0.92,
                EMBEDDING_MODEL: "text-embedding-3-small",
                COMPLETION_MAX_TOKENS: 1024,
                HOT_CACHE_TTL_SECONDS: 3600,
              };
              return config[key] !== undefined ? config[key] : defaultValue;
            },
          },
        },
        {
          provide: PinoLogger,
          useValue: {
            setContext: jest.fn(),
            info: jest.fn(),
            error: jest.fn(),
            warn: jest.fn(),
          },
        },
        {
          provide: GatewayRequestControlService,
          useValue: {
            execute: async (
              _apiKeyId: string,
              _key: string,
              readCache: () => Promise<string | null>,
              mapCache: (response: string) => Promise<unknown>,
              work: () => Promise<unknown>,
            ) => {
              const cached = await readCache();
              return cached === null ? work() : mapCache(cached);
            },
          },
        },
        {
          provide: GatewayMetricsService,
          useValue: {
            recordSuccess: jest.fn(),
            recordFailure: jest.fn(),
            recordProviderUsage: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<GatewayService>(GatewayService);
  });

  it("should return cached response on cache HIT", async () => {
    mockGatewayRepository.findSimilarCache.mockResolvedValue({
      id: "cache-1",
      response: "Cached response",
      similarity: 0.95,
    });

    const result = await service.processRequest("Test prompt", {
      apiKeyId: "key-1",
      tenantId: null,
      cacheScope: "private",
    } satisfies GatewayIdentity);

    expect(result.source).toBe("cache");
    expect(result.response).toBe("Cached response");
    expect(mockGatewayRepository.incrementHitCount).toHaveBeenCalledWith(
      "cache-1",
    );
  });

  it("should call LLM provider on cache MISS", async () => {
    mockGatewayRepository.findSimilarCache.mockResolvedValue(null);

    const result = await service.processRequest("New prompt", {
      apiKeyId: "key-1",
      tenantId: null,
      cacheScope: "private",
    } satisfies GatewayIdentity);

    expect(result.source).toBe("llm");
    expect(result.response).toBe("Mocked LLM Response");
    expect(mockLlmProvider.chatCompletion).toHaveBeenCalled();
    expect(mockGatewayRepository.saveToCache).toHaveBeenCalled();
  });

  it("does not cache truncated provider responses", async () => {
    mockGatewayRepository.findSimilarCache.mockResolvedValue(null);
    mockLlmProvider.chatCompletion.mockResolvedValue({
      content: "Truncated response",
      promptTokens: 10,
      completionTokens: 20,
      finishReason: "length",
    });

    const result = await service.processRequest("New prompt", {
      apiKeyId: "key-1",
      tenantId: null,
      cacheScope: "private",
    } satisfies GatewayIdentity);

    expect(result.source).toBe("llm");
    expect(mockGatewayRepository.saveToCache).not.toHaveBeenCalled();
    expect(mockRequestLogRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ finishReason: "length" }),
    );
  });

  it("should return a service-unavailable error for retryable provider failures", async () => {
    mockLlmProvider.generateEmbedding.mockRejectedValue(
      new LlmProviderException("Upstream timed out", "openai", undefined, true),
    );

    await expect(
      service.processRequest("New prompt", {
        apiKeyId: "key-1",
        tenantId: null,
        cacheScope: "private",
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(mockRequestLogRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 503 }),
    );
  });
});
