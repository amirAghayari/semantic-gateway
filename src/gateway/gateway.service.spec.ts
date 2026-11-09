import { Test, TestingModule } from "@nestjs/testing";
import { jest } from "@jest/globals";
import { GatewayService } from "./gateway.service";
import {
  GATEWAY_REPOSITORY,
  type IGatewayRepository,
} from "./interfaces/gateway.repository.interface";
import { ConfigService } from "@nestjs/config";
import { PinoLogger } from "nestjs-pino";
import {
  LLM_PROVIDER,
  type ILLMProvider,
} from "./interfaces/llm-provider.interface";
import type { GatewayIdentity } from "./api-key.guard";
import { HOT_CACHE } from "./interfaces/hot-cache.interface.js";
import { CacheContextService } from "./cache/cache-context.service.js";
import { RequestLogService } from "./logging/request-log.service.js";
import { LlmProviderException } from "./errors/llm-provider.exception.js";
import { ServiceUnavailableException } from "@nestjs/common";
import { GatewayRequestControlService } from "./gateway-request-control.service.js";
import { GatewayMetricsService } from "./metrics/gateway-metrics.service.js";

describe("GatewayService", () => {
  let service: GatewayService;
  let mockGatewayRepository: jest.Mocked<IGatewayRepository>;
  let mockLlmProvider: jest.Mocked<ILLMProvider>;

  beforeEach(async () => {
    mockGatewayRepository = {
      findSimilarCache: jest
        .fn<IGatewayRepository["findSimilarCache"]>()
        .mockResolvedValue(null),
      incrementHitCount: jest
        .fn<IGatewayRepository["incrementHitCount"]>()
        .mockResolvedValue(undefined),
      createRequestLog: jest
        .fn<IGatewayRepository["createRequestLog"]>()
        .mockResolvedValue(undefined),
      saveToCache: jest
        .fn<IGatewayRepository["saveToCache"]>()
        .mockResolvedValue(undefined),
    };

    mockLlmProvider = {
      generateEmbedding: jest
        .fn<ILLMProvider["generateEmbedding"]>()
        .mockResolvedValue([0.1, 0.2, 0.3]),
      chatCompletion: jest
        .fn<ILLMProvider["chatCompletion"]>()
        .mockResolvedValue({
          content: "Mocked LLM Response",
          promptTokens: 10,
          completionTokens: 20,
        }),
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
          provide: ConfigService,
          useValue: {
            get: (key: string, defaultValue?: any) => {
              const config: Record<string, number | string> = {
                SEMANTIC_THRESHOLD: 0.92,
                EMBEDDING_MODEL: "text-embedding-3-small",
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

    expect(mockGatewayRepository.createRequestLog).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 503 }),
    );
  });
});
