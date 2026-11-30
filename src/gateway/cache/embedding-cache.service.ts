import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { RedisService } from "../../infrastructure/redis/redis.service.js";
import { PinoLogger } from "nestjs-pino";

/**
 * Cost-saving cache for embedding vectors. Semantic cache lookups still need
 * an embedding even when the prompt was never seen before, and embedding
 * providers are billed per token.
 */
@Injectable()
export class EmbeddingCacheService {
  private readonly ttlSeconds: number;

  constructor(
    private readonly redis: RedisService,
    config: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(EmbeddingCacheService.name);
    const configured = Number(
      config.get<string | number>("EMBEDDING_CACHE_TTL_SECONDS", 86_400),
    );
    this.ttlSeconds =
      Number.isSafeInteger(configured) && configured > 0 ? configured : 86_400;
  }

  async getOrGenerate(
    embeddingModel: string,
    promptHash: string,
    dimensions: number,
    generate: () => Promise<number[]>,
  ): Promise<number[]> {
    const key = `gw:embedding:${embeddingModel}:${promptHash}`;
    let cached: string | null = null;
    try {
      cached = await this.redis.get(key);
    } catch (error) {
      this.logger.warn(
        { err: error, operation: "read", capability: "embedding-cache" },
        "Redis embedding-cache read failed; generating embedding",
      );
    }
    if (cached) {
      try {
        const embedding = JSON.parse(cached) as unknown;
        if (
          Array.isArray(embedding) &&
          embedding.length === dimensions &&
          embedding.every(
            (value) => typeof value === "number" && Number.isFinite(value),
          )
        ) {
          return embedding;
        }
      } catch (error) {
        this.logger.warn(
          { err: error, operation: "decode", capability: "embedding-cache" },
          "Invalid embedding-cache entry; generating embedding",
        );
      }
    }

    const embedding = await generate();
    if (embedding.length === dimensions) {
      try {
        await this.redis.set(key, JSON.stringify(embedding), this.ttlSeconds);
      } catch (error) {
        this.logger.warn(
          { err: error, operation: "write", capability: "embedding-cache" },
          "Redis embedding-cache write failed; keeping generated embedding",
        );
      }
    }
    return embedding;
  }
}
