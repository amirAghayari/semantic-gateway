import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../infrastructure/prisma/prisma.service";
import type { IGatewayRepository } from "../interfaces/gateway.repository.interface.js";
import { fingerprintCacheContext } from "../cache/cache-context.js";

@Injectable()
export class PrismaGatewayRepository implements IGatewayRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findSimilarCache(
    embedding: number[],
    threshold: number,
    context: Parameters<IGatewayRepository["findSimilarCache"]>[2],
  ) {
    const vectorString = this.toVectorString(embedding);
    const contextHash = fingerprintCacheContext(context);

    const results = await this.prisma.$queryRaw<
      Array<{
        id: string;
        prompt: string;
        response: string;
        similarity: number;
      }>
    >`
      SELECT 
        id, 
        response, 
        (1 - (embedding <=> ${vectorString}::vector)) AS similarity
      FROM semantic_cache
      WHERE embedding_model = ${context.embeddingModel}
        AND cache_scope = ${context.scope.type}
        AND api_key_id IS NOT DISTINCT FROM ${context.scope.apiKeyId}
        AND tenant_id IS NOT DISTINCT FROM ${context.scope.tenantId}
        AND cache_context_hash = ${contextHash}
        AND (embedding <=> ${vectorString}::vector) <= ${1 - threshold}
      ORDER BY embedding <=> ${vectorString}::vector ASC
      LIMIT 1;
    `;

    return results.length > 0 ? results[0] : null;
  }

  async saveToCache(data: {
    prompt: string | null;
    response: string;
    embedding: number[];
    context: Parameters<IGatewayRepository["saveToCache"]>[0]["context"];
  }) {
    const vectorString = this.toVectorString(data.embedding);
    const contextHash = fingerprintCacheContext(data.context);
    const generationParameters = JSON.stringify(
      data.context.generationParameters,
    );

    await this.prisma.$executeRaw`
      INSERT INTO semantic_cache (id, prompt, response, embedding, embedding_model, cache_scope, api_key_id, tenant_id, cache_context_hash, completion_model, system_prompt_version, generation_parameters, hit_count, created_at, updated_at)
      VALUES (gen_random_uuid(), ${data.prompt}, ${data.response}, ${vectorString}::vector, ${data.context.embeddingModel}, ${data.context.scope.type}, ${data.context.scope.apiKeyId}, ${data.context.scope.tenantId}, ${contextHash}, ${data.context.completionModel}, ${data.context.systemPromptVersion}, ${generationParameters}::jsonb, 1, NOW(), NOW());
    `;
  }

  async incrementHitCount(id: string) {
    await this.prisma.semanticCache.update({
      where: { id },
      data: { hitCount: { increment: 1 } },
    });
  }

  // TODO : write this func in requestLog repository not this file
  async createRequestLog(data: {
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
  }) {
    await this.prisma.requestLog.create({
      data: {
        apiKeyId: data.apiKeyId,
        prompt: data.prompt,
        isCacheHit: data.isCacheHit,
        similarity: data.similarity,
        latencyMs: data.latencyMs,
        promptTokens: data.promptTokens ?? 0,
        completionTokens: data.completionTokens ?? 0,
        completionModel: data.completionModel,
        errorStage: data.errorStage,
        errorCode: data.errorCode,
        errorType: data.errorType,
        statusCode: data.statusCode,
      },
    });
  }

  private toVectorString(embedding: number[]): string {
    return `[${embedding.join(",")}]`;
  }
}
