import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { MembershipRole } from "@prisma/client";
import { createHash, randomBytes } from "node:crypto";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";

const MANAGEMENT_ROLES: MembershipRole[] = [
  MembershipRole.OWNER,
  MembershipRole.ADMIN,
];

export interface ApiKeyListItem {
  id: string;
  name: string;
  keyPrefix: string;
  cacheScope: string;
  isActive: boolean;
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
}

@Injectable()
export class ApiKeyManagementService {
  constructor(private readonly prisma: PrismaService) {}

  async list(tenantId: string, userId: string): Promise<ApiKeyListItem[]> {
    await this.assertCanManageKeys(tenantId, userId);
    return this.prisma.apiKey.findMany({
      where: { tenantId },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        cacheScope: true,
        isActive: true,
        createdAt: true,
        expiresAt: true,
        revokedAt: true,
      },
      orderBy: { createdAt: "desc" },
    });
  }

  async create(
    tenantId: string,
    userId: string,
    input: {
      name: string;
      cacheScope: "private" | "tenant";
      expiresAt?: string;
    },
  ): Promise<{ key: string; apiKey: ApiKeyListItem }> {
    await this.assertCanManageKeys(tenantId, userId);

    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (expiresAt && expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException("API key expiration must be in the future");
    }

    const key = `sg_live_${randomBytes(32).toString("base64url")}`;
    const created = await this.prisma.apiKey.create({
      data: {
        keyHash: this.hashKey(key),
        keyPrefix: key.slice(0, 15),
        name: input.name.trim(),
        cacheScope: input.cacheScope,
        tenantId,
        createdByUserId: userId,
        ...(expiresAt ? { expiresAt } : {}),
      },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        cacheScope: true,
        isActive: true,
        createdAt: true,
        expiresAt: true,
        revokedAt: true,
      },
    });

    return { key, apiKey: created };
  }

  async revoke(
    tenantId: string,
    keyId: string,
    userId: string,
  ): Promise<{ message: string }> {
    await this.assertCanManageKeys(tenantId, userId);

    const revokedAt = new Date();
    const result = await this.prisma.apiKey.updateMany({
      where: {
        id: keyId,
        tenantId,
        isActive: true,
        revokedAt: null,
      },
      data: { isActive: false, revokedAt },
    });
    if (result.count === 0) {
      const existing = await this.prisma.apiKey.findFirst({
        where: { id: keyId, tenantId },
        select: { id: true },
      });
      if (!existing) throw new NotFoundException("API key not found");
    }

    return { message: "API key revoked." };
  }

  private async assertCanManageKeys(
    tenantId: string,
    userId: string,
  ): Promise<void> {
    const membership = await this.prisma.tenantMembership.findUnique({
      where: { userId_tenantId: { userId, tenantId } },
      select: { role: true },
    });
    if (!membership || !MANAGEMENT_ROLES.includes(membership.role)) {
      throw new NotFoundException("Workspace not found");
    }
  }

  private hashKey(key: string): string {
    return createHash("sha256").update(key).digest("hex");
  }
}
