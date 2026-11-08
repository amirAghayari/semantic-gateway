import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../infrastructure/prisma/prisma.service.js";
import type {
  ApiKeyListItem,
  IApiKeyManagementRepository,
} from "../interfaces/api-key-management.repository.interface.js";

const API_KEY_FIELDS = {
  id: true,
  name: true,
  keyPrefix: true,
  cacheScope: true,
  isActive: true,
  createdAt: true,
  expiresAt: true,
  revokedAt: true,
} as const;

@Injectable()
export class PrismaApiKeyManagementRepository implements IApiKeyManagementRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findMembershipRole(
    userId: string,
    tenantId: string,
  ): Promise<string | null> {
    const membership = await this.prisma.tenantMembership.findUnique({
      where: { userId_tenantId: { userId, tenantId } },
      select: { role: true },
    });
    return membership?.role ?? null;
  }

  listByTenant(tenantId: string): Promise<ApiKeyListItem[]> {
    return this.prisma.apiKey.findMany({
      where: { tenantId },
      select: API_KEY_FIELDS,
      orderBy: { createdAt: "desc" },
    });
  }

  create(
    data: {
      keyHash: string;
      keyPrefix: string;
      name: string;
      cacheScope: "private" | "tenant";
      tenantId: string;
      createdByUserId: string;
      expiresAt: Date | null;
    },
    maxActiveKeys: number,
    now: Date,
  ): Promise<ApiKeyListItem | null> {
    return this.prisma.$transaction(
      async (tx) => {
        const activeCount = await tx.apiKey.count({
          where: {
            tenantId: data.tenantId,
            isActive: true,
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
        });
        if (activeCount >= maxActiveKeys) return null;

        return tx.apiKey.create({
          data: {
            keyHash: data.keyHash,
            keyPrefix: data.keyPrefix,
            name: data.name,
            cacheScope: data.cacheScope,
            tenantId: data.tenantId,
            createdByUserId: data.createdByUserId,
            ...(data.expiresAt ? { expiresAt: data.expiresAt } : {}),
          },
          select: API_KEY_FIELDS,
        });
      },
      { isolationLevel: "Serializable" },
    );
  }

  async revoke(
    tenantId: string,
    keyId: string,
    revokedAt: Date,
  ): Promise<number> {
    const result = await this.prisma.apiKey.updateMany({
      where: { id: keyId, tenantId, isActive: true, revokedAt: null },
      data: { isActive: false, revokedAt },
    });
    return result.count;
  }

  async existsInTenant(tenantId: string, keyId: string): Promise<boolean> {
    const record = await this.prisma.apiKey.findFirst({
      where: { id: keyId, tenantId },
      select: { id: true },
    });
    return record !== null;
  }
}
