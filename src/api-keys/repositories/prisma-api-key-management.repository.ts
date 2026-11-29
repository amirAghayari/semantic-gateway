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
  lastUsedAt: true,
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

  listByTenant(tenantId: string, limit: number): Promise<ApiKeyListItem[]> {
    return this.prisma.apiKey.findMany({
      where: { tenantId },
      select: API_KEY_FIELDS,
      orderBy: { createdAt: "desc" },
      take: limit,
    });
  }

  countActiveByTenant(tenantId: string, now: Date): Promise<number> {
    return this.prisma.apiKey.count({
      where: {
        tenantId,
        isActive: true,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    });
  }

  create(
    data: {
      keyHash: string;
      keyPrefix: string;
      name: string;
      cacheScope: "private" | "tenant" | "global";
      tenantId: string;
      createdByUserId: string;
      expiresAt: Date | null;
    },
    maxActiveKeys: number,
    now: Date,
  ): Promise<ApiKeyListItem | null> {
    return this.retrySerializationFailure(() =>
      this.prisma.$transaction(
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
        // isolationLevel "Serializable" is used to prevent race conditions when counting and creating API keys
        { isolationLevel: "Serializable" },
      ),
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

  async findKeyHash(tenantId: string, keyId: string): Promise<string | null> {
    const record = await this.prisma.apiKey.findFirst({
      where: { id: keyId, tenantId },
      select: { keyHash: true },
    });
    return record?.keyHash ?? null;
  }

  // This method retries the provided operation in case of a serialization failure (Prisma error code P2034).
  private async retrySerializationFailure<T>(
    operation: () => Promise<T>,
  ): Promise<T> {
    const maxAttempts = 3;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await operation();
      } catch (error) {
        lastError = error;
        if (!this.isSerializationFailure(error) || attempt === maxAttempts) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, attempt * 25));
      }
    }

    throw lastError;
  }

  // This method checks if the provided error is a serialization failure (Prisma error code P2034).
  private isSerializationFailure(error: unknown): boolean {
    return (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: unknown }).code === "P2034"
    );
  }
}
