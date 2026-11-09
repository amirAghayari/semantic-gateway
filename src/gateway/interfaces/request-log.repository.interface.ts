export interface CreateRequestLogInput {
  apiKeyId?: string;
  tenantId?: string | null;
  prompt: string | null;
  promptHash?: string | null;
  isCacheHit: boolean;
  similarity: number | null;
  cacheId?: string | null;
  latencyMs: number;
  provider?: string | null;
  promptTokens?: number;
  completionTokens?: number;
  completionModel?: string | null;
  finishReason?: string | null;
  costUsd?: number | null;
  errorStage?: string;
  errorCode?: string;
  errorType?: string;
  statusCode?: number;
}

export interface IRequestLogRepository {
  create(data: CreateRequestLogInput): Promise<void>;
}

export const REQUEST_LOG_REPOSITORY = Symbol("REQUEST_LOG_REPOSITORY");
