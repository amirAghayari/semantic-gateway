import type { CacheContext } from "../cache/cache-context.js";

export type CacheScope =
  | { type: "private"; apiKeyId: string; tenantId: null }
  | { type: "tenant"; apiKeyId: null; tenantId: string }
  | { type: "global"; apiKeyId: null; tenantId: null };

export interface IGatewayRepository {
  findExactCache(
    promptHash: string,
    context: CacheContext,
  ): Promise<{
    id: string;
    response: string;
    similarity: number;
  } | null>;

  findSimilarCache(
    embedding: number[],
    threshold: number,
    context: CacheContext,
  ): Promise<{
    id: string;
    response: string;
    similarity: number;
  } | null>;

  saveToCache(data: {
    prompt: string | null;
    promptHash: string;
    response: string;
    embedding: number[];
    context: CacheContext;
  }): Promise<void>;

  incrementHitCount(id: string): Promise<void>;
}

export const GATEWAY_REPOSITORY = Symbol("GATEWAY_REPOSITORY");
