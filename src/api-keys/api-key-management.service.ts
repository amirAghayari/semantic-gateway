import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { MembershipRole } from "@prisma/client";
import { createHash, randomBytes } from "node:crypto";
import {
  API_KEY_MANAGEMENT_REPOSITORY,
  type ApiKeyListItem,
  type IApiKeyManagementRepository,
} from "./interfaces/api-key-management.repository.interface.js";

@Injectable()
export class ApiKeyManagementService {
  constructor(
    @Inject(API_KEY_MANAGEMENT_REPOSITORY)
    private readonly repository: IApiKeyManagementRepository,
  ) {}

  async list(tenantId: string, userId: string): Promise<ApiKeyListItem[]> {
    await this.assertCanManageKeys(tenantId, userId);
    return this.repository.listByTenant(tenantId);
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
    if (expiresAt && Number.isNaN(expiresAt.getTime())) {
      throw new BadRequestException("Invalid expiration date");
    }

    if (expiresAt && expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException("API key expiration must be in the future");
    }

    const key = `sg_live_${randomBytes(32).toString("base64url")}`;
    const created = await this.repository.create({
      keyHash: this.hashKey(key),
      keyPrefix: key.slice(0, 15),
      name: input.name.trim(),
      cacheScope: input.cacheScope,
      tenantId,
      createdByUserId: userId,
      expiresAt,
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
    const revokedCount = await this.repository.revoke(
      tenantId,
      keyId,
      revokedAt,
    );
    if (revokedCount === 0) {
      const exists = await this.repository.existsInTenant(tenantId, keyId);
      if (!exists) throw new NotFoundException("API key not found");
    }

    return { message: "API key revoked." };
  }

  private async assertCanManageKeys(
    tenantId: string,
    userId: string,
  ): Promise<void> {
    const role = await this.repository.findMembershipRole(userId, tenantId);
    if (role !== MembershipRole.OWNER && role !== MembershipRole.ADMIN) {
      throw new NotFoundException("Workspace not found");
    }
  }

  private hashKey(key: string): string {
    return createHash("sha256").update(key).digest("hex");
  }
}
