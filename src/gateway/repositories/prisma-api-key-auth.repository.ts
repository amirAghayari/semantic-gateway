import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../infrastructure/prisma/prisma.service.js";
import type { IApiKeyAuthRepository } from "../interfaces/api-key-auth.repository.interface.js";

@Injectable()
export class PrismaApiKeyAuthRepository implements IApiKeyAuthRepository {
  constructor(private readonly prisma: PrismaService) {}

  findByHash(keyHash: string) {
    return this.prisma.apiKey.findUnique({
      where: { keyHash },
      select: {
        id: true,
        createdByUserId: true,
        isActive: true,
        tenantId: true,
        cacheScope: true,
        expiresAt: true,
        revokedAt: true,
      },
    });
  }

  async touchLastUsed(apiKeyId: string): Promise<void> {
    await this.prisma.apiKey.update({
      where: { id: apiKeyId },
      data: { lastUsedAt: new Date() },
      select: { id: true },
    });
  }
}
