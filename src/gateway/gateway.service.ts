import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PinoLogger } from "nestjs-pino";
import {
  GATEWAY_REPOSITORY,
  type IGatewayRepository,
} from "./interfaces/gateway.repository.interface.js";
import {
  LLM_PROVIDER,
  type ILLMProvider,
} from "./providers/llm-provider.interface.js";

export interface GatewayResult {
  source: "cache" | "llm";
  similarity: number | null;
  response: string;
  latencyMs: number;
}

@Injectable()
export class GatewayService {
  private readonly similarityThreshold: number;
  private readonly modelName: string;

  constructor(
    @Inject(GATEWAY_REPOSITORY)
    private readonly gatewayRepository: IGatewayRepository,
    @Inject(LLM_PROVIDER)
    private readonly llmProvider: ILLMProvider,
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

    this.modelName =
      configService.get<string>("EMBEDDING_MODEL")?.trim() ||
      "text-embedding-3-small";
  }

  async processRequest(prompt: string, apiKeyId?: string): Promise<GatewayResult> {
    const normalizedPrompt = prompt.trim();
    if (!normalizedPrompt) {
      throw new BadRequestException("Prompt cannot be empty");
    }

    const startedAt = performance.now();

    try {
      const embedding = await this.llmProvider.generateEmbedding(normalizedPrompt);
      const cached = await this.gatewayRepository.findSimilarCache(
        embedding,
        this.similarityThreshold,
      );

      if (cached) {
        const latencyMs = this.elapsedMs(startedAt);
        this.logger.info(
          { cacheId: cached.id, similarity: cached.similarity, latencyMs },
          "Semantic cache hit",
        );

        await this.persistBestEffort("cache hit", [
          ["increment cache hit", () => this.gatewayRepository.incrementHitCount(cached.id)],
          ["write request log", () =>
            this.gatewayRepository.createRequestLog({
              apiKeyId,
              prompt: normalizedPrompt,
              isCacheHit: true,
              similarity: cached.similarity,
              latencyMs,
            })],
        ]);

        return {
          source: "cache",
          similarity: cached.similarity,
          response: cached.response,
          latencyMs,
        };
      }

      const completion = await this.llmProvider.chatCompletion(normalizedPrompt);
      const latencyMs = this.elapsedMs(startedAt);
      this.logger.info(
        {
          latencyMs,
          promptTokens: completion.promptTokens,
          completionTokens: completion.completionTokens,
        },
        "LLM response generated",
      );

      await this.persistBestEffort("cache miss", [
        ["save semantic cache", () =>
          this.gatewayRepository.saveToCache({
            prompt: normalizedPrompt,
            response: completion.content,
            embedding,
            modelName: this.modelName,
          })],
        ["write request log", () =>
          this.gatewayRepository.createRequestLog({
            apiKeyId,
            prompt: normalizedPrompt,
            isCacheHit: false,
            similarity: null,
            latencyMs,
            promptTokens: completion.promptTokens,
            completionTokens: completion.completionTokens,
          })],
      ]);

      return {
        source: "llm",
        similarity: null,
        response: completion.content,
        latencyMs,
      };
    } catch (error) {
      this.logger.error(
        { err: error, latencyMs: this.elapsedMs(startedAt) },
        "Gateway request failed",
      );
      throw error;
    }
  }

  private elapsedMs(startedAt: number): number {
    return Math.max(0, Math.round(performance.now() - startedAt));
  }

  private async persistBestEffort(
    operation: string,
    tasks: Array<[name: string, task: () => Promise<unknown>]>,
  ): Promise<void> {
    const results = await Promise.allSettled(tasks.map(([, task]) => task()));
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
