import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../infrastructure/prisma/prisma.service.js";
import type { IGatewayRepository } from "../interfaces/gateway.repository.interface.js";
import { fingerprintCacheContext } from "../cache/cache-context.js";

@Injectable()
export class PrismaGatewayRepository implements IGatewayRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findExactCache(
    promptHash: string,
    // utilize Parameters utility type to extract the type of the second parameter (context) from the findExactCache method in IGatewayRepository
    context: Parameters<IGatewayRepository["findExactCache"]>[1],
  ) {
    const contextHash = fingerprintCacheContext(context);

    // Exact repeat: hits the prompt-hash index and avoids the vector scan.
    const results = await this.prisma.$queryRaw<
      Array<{
        id: string;
        response: string;
      }>
    >`
      SELECT id, response
      FROM semantic_cache
      WHERE prompt_hash = ${promptHash}
        AND embedding_model = ${context.embeddingModel}
        AND cache_scope = ${context.scope.type}
        AND api_key_id IS NOT DISTINCT FROM ${context.scope.apiKeyId}
        AND tenant_id IS NOT DISTINCT FROM ${context.scope.tenantId}
        AND cache_context_hash = ${contextHash}
      ORDER BY created_at DESC
      LIMIT 1;
    `;

    return results.length > 0 ? { ...results[0], similarity: 1 } : null;
  }

  async findSimilarCache(
    embedding: number[],
    threshold: number,
    context: Parameters<IGatewayRepository["findSimilarCache"]>[2],
  ) {
    const vectorString = this.toVectorString(embedding);
    const contextHash = fingerprintCacheContext(context);

    // pgvector applies filters after an approximate index scan. With selective
    // filters (tenant/key/context) that can return no rows even when a match
    // exists. A materialized CTE forces an exact, scope-isolated search.
    const results = await this.prisma.$queryRaw<
      Array<{
        id: string;
        response: string;
        similarity: number;
      }>
    >`
      WITH filtered AS MATERIALIZED (
        SELECT
          id,
          response,
          embedding <=> ${vectorString}::vector AS distance
        FROM semantic_cache
        WHERE embedding_model = ${context.embeddingModel}
          AND cache_scope = ${context.scope.type}
          AND api_key_id IS NOT DISTINCT FROM ${context.scope.apiKeyId}
          AND tenant_id IS NOT DISTINCT FROM ${context.scope.tenantId}
          AND cache_context_hash = ${contextHash}
      )
      SELECT
        id,
        response,
        (1 - distance) AS similarity
      FROM filtered
      WHERE distance <= ${1 - threshold}
      ORDER BY distance ASC
      LIMIT 1;
    `;

    return results.length > 0 ? results[0] : null;
  }

  async saveToCache(data: {
    prompt: string | null;
    promptHash: string;
    response: string;
    embedding: number[];
    context: Parameters<IGatewayRepository["saveToCache"]>[0]["context"];
  }) {
    const vectorString = this.toVectorString(data.embedding);
    const contextHash = fingerprintCacheContext(data.context);
    // serialize generationParameters to JSON string for storage in the database
    const generationParameters = JSON.stringify(
      data.context.generationParameters,
    );

    await this.prisma.$executeRaw`
      INSERT INTO semantic_cache (id, prompt, prompt_hash, response, embedding, embedding_model, cache_scope, api_key_id, tenant_id, cache_context_hash, completion_model, system_prompt_version, generation_parameters, hit_count, created_at, updated_at)
      VALUES (gen_random_uuid(), ${data.prompt}, ${data.promptHash}, ${data.response}, ${vectorString}::vector, ${data.context.embeddingModel}, ${data.context.scope.type}, ${data.context.scope.apiKeyId}, ${data.context.scope.tenantId}, ${contextHash}, ${data.context.completionModel}, ${data.context.systemPromptVersion}, ${generationParameters}::jsonb, 1, NOW(), NOW());
    `;
    // Note: jsonb is used to store the generationParameters as a JSON object in the database, allowing for efficient querying and retrieval of these parameters later on.
  }

  async incrementHitCount(id: string) {
    await this.prisma.semanticCache.update({
      where: { id },
      data: { hitCount: { increment: 1 } },
    });
  }

  private toVectorString(embedding: number[]): string {
    return `[${embedding.join(",")}]`;
  }
}
