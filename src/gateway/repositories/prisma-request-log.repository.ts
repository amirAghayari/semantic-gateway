import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../infrastructure/prisma/prisma.service.js";
import type {
  CreateRequestLogInput,
  IRequestLogRepository,
} from "../interfaces/request-log.repository.interface.js";

@Injectable()
export class PrismaRequestLogRepository implements IRequestLogRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: CreateRequestLogInput): Promise<void> {
    await this.prisma.requestLog.create({
      data: {
        apiKeyId: data.apiKeyId,
        tenantId: data.tenantId,
        prompt: data.prompt,
        promptHash: data.promptHash,
        isCacheHit: data.isCacheHit,
        similarity: data.similarity,
        cacheId: data.cacheId,
        latencyMs: data.latencyMs,
        provider: data.provider,
        promptTokens: data.promptTokens ?? 0,
        completionTokens: data.completionTokens ?? 0,
        completionModel: data.completionModel,
        finishReason: data.finishReason,
        costUsd: data.costUsd ?? undefined,
        errorStage: data.errorStage,
        errorCode: data.errorCode,
        errorType: data.errorType,
        statusCode: data.statusCode,
      },
    });
  }
}
