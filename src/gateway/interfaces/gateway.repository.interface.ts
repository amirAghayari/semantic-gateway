import type { CacheContext } from "../cache/cache-context.js";

export type CacheScope =
  | { type: "private"; apiKeyId: string; tenantId: null }
  | { type: "tenant"; apiKeyId: null; tenantId: string }
  | { type: "global"; apiKeyId: null; tenantId: null };

export interface IGatewayRepository {
  findSimilarCache(
    embedding: number[],
    threshold: number,
    context: CacheContext,
  ): Promise<{
    id: string;
    prompt: string;
    response: string;
    similarity: number;
  } | null>;

  saveToCache(data: {
    prompt: string | null;
    response: string;
    embedding: number[];
    context: CacheContext;
  }): Promise<void>;

  incrementHitCount(id: string): Promise<void>;

  createRequestLog(data: {
    apiKeyId?: string;
    prompt: string | null;
    isCacheHit: boolean;
    similarity: number | null;
    latencyMs: number;
    promptTokens?: number;
    completionTokens?: number;
    completionModel?: string;
    errorStage?: string;
    errorCode?: string;
    errorType?: string;
    statusCode?: number;
  }): Promise<void>;
}

export const GATEWAY_REPOSITORY = Symbol("GATEWAY_REPOSITORY");
