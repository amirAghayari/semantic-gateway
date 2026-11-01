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

  createRequestLog(data: {
    apiKeyId?: string;
    prompt: string;
    isCacheHit: boolean;
    similarity: number | null;
    latencyMs: number;
    promptTokens?: number;
    completionTokens?: number;
  }): Promise<void>;
}

// توکن اختصاصی برای تزریق وابستگی (Dependency Injection Token)
export const GATEWAY_REPOSITORY = Symbol("GATEWAY_REPOSITORY");
