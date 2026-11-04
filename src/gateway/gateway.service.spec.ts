import { Test, TestingModule } from "@nestjs/testing";
import { jest } from "@jest/globals";
import { GatewayService } from "./gateway.service";
import { GATEWAY_REPOSITORY } from "./interfaces/gateway.repository.interface";
import { ConfigService } from "@nestjs/config";
import { PinoLogger } from "nestjs-pino";
import { LLM_PROVIDER } from "./interfaces/llm-provider.interface";

describe("GatewayService", () => {
  let service: GatewayService;
  let mockGatewayRepository: any;
  let mockLlmProvider: any;

  beforeEach(async () => {
    mockGatewayRepository = {
      findSimilarCache: jest.fn(),
      incrementHitCount: jest.fn(),
      createRequestLog: jest.fn(),
      saveToCache: jest.fn(),
    };

    mockLlmProvider = {
      generateEmbedding: jest.fn().mockResolvedValue([0.1, 0.2, 0.3]),
      chatCompletion: jest.fn().mockResolvedValue({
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
      ],
    }).compile();

    service = module.get<GatewayService>(GatewayService);
  });

  it("should return cached response on cache HIT", async () => {
    mockGatewayRepository.findSimilarCache.mockResolvedValue({
      id: "cache-1",
      prompt: "Test prompt",
      response: "Cached response",
      similarity: 0.95,
    });

    const result = await service.processRequest("Test prompt", {
      apiKeyId: "key-1",
    } as any);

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
    } as any);

    expect(result.source).toBe("llm");
    expect(result.response).toBe("Mocked LLM Response");
    expect(mockLlmProvider.chatCompletion).toHaveBeenCalled();
    expect(mockGatewayRepository.saveToCache).toHaveBeenCalled();
  });
});
