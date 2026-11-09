import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { RedisService } from "../../infrastructure/redis/redis.service.js";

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
  ) {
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
    const cached = await this.redis.get(key);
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
      } catch {
        // Corrupt cache entry: regenerate below.
      }
    }

    const embedding = await generate();
    if (embedding.length === dimensions) {
      void this.redis.set(key, JSON.stringify(embedding), this.ttlSeconds);
    }
    return embedding;
  }
}
