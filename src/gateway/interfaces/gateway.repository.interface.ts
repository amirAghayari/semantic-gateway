// src/gateway/gateway.repository.interface.ts

export interface IGatewayRepository {
  findSimilarCache(
    embedding: number[],
    threshold: number,
  ): Promise<{
    id: string;
    prompt: string;
    response: string;
    similarity: number;
  } | null>;

  saveToCache(data: {
    prompt: string;
    response: string;
    embedding: number[];
    modelName: string;
  }): Promise<void>;

  incrementHitCount(id: string): Promise<void>;

  // todo :  write this on requestLog interface not here
  createRequestLog(data: {
    apiKeyId?: string;
    prompt: string;
    isCacheHit: boolean;
    similarity: number | null;
    latencyMs: number;
    promptTokens?: number;
    completionTokens?: number;
  }): Promise<any>;
}

// توکن اختصاصی برای تزریق وابستگی (Dependency Injection Token)
export const GATEWAY_REPOSITORY = Symbol("GATEWAY_REPOSITORY");
