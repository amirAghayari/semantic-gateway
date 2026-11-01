import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { IGatewayRepository } from "../interfaces/gateway.repository.interface";

@Injectable()
export class PrismaGatewayRepository implements IGatewayRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findSimilarCache(embedding: number[], threshold: number) {
    const vectorString = this.toVectorString(embedding);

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
        prompt, 
        response, 
        (1 - (embedding <=> ${vectorString}::vector)) AS similarity
      FROM semantic_caches
      WHERE (1 - (embedding <=> ${vectorString}::vector)) >= ${threshold}
      ORDER BY similarity DESC
      LIMIT 1;
    `;

    return results.length > 0 ? results[0] : null;
  }

  async saveToCache(data: {
    prompt: string;
    response: string;
    embedding: number[];
    modelName: string;
  }) {
    const vectorString = this.toVectorString(data.embedding);

    await this.prisma.$executeRaw`
      INSERT INTO semantic_caches (id, prompt, response, embedding, model_name, hit_count, created_at, updated_at)
      VALUES (gen_random_uuid(), ${data.prompt}, ${data.response}, ${vectorString}::vector, ${data.modelName}, 1, NOW(), NOW());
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
    prompt: string;
    isCacheHit: boolean;
    similarity: number | null;
    latencyMs: number;
    promptTokens?: number;
    completionTokens?: number;
  }) {
    return await this.prisma.requestLog.create({
      data: {
        apiKeyId: data.apiKeyId,
        prompt: data.prompt,
        isCacheHit: data.isCacheHit,
        similarity: data.similarity,
        latencyMs: data.latencyMs,
        promptTokens: data.promptTokens ?? 0,
        completionTokens: data.completionTokens ?? 0,
      },
    });
  }

  private toVectorString(embedding: number[]): string {
    return `[${embedding.join(",")}]`;
  }
}
