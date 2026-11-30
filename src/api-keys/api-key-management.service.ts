import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { MembershipRole } from "@prisma/client";
import { createHash, randomBytes } from "node:crypto";
import {
  API_KEY_MANAGEMENT_REPOSITORY,
  type ApiKeyListItem,
  type IApiKeyManagementRepository,
} from "./interfaces/api-key-management.repository.interface.js";
import { RedisService } from "../infrastructure/redis/redis.service.js";
import { ApiKeyCacheService } from "../infrastructure/redis/api-key-cache.service.js";

interface LocalQuota {
  count: number;
  expiresAt: number;
}

@Injectable()
export class ApiKeyManagementService {
  private readonly localQuotas = new Map<string, LocalQuota>();
  private readonly maxActiveKeys: number;
  private readonly creationLimit: number;
  private readonly creationWindowSeconds: number;
  private readonly defaultCacheScope: "private" | "tenant" | "global";
  private readonly allowGlobalCacheScope: boolean;
  private readonly isProduction: boolean;

  constructor(
    @Inject(API_KEY_MANAGEMENT_REPOSITORY)
    private readonly repository: IApiKeyManagementRepository,
    private readonly redis: RedisService,
    private readonly apiKeyCache: ApiKeyCacheService,
    config: ConfigService,
  ) {
    this.isProduction =
      config.get<string>("NODE_ENV", "development") === "production";
    const cacheScope = config.get<string>("CACHE_SCOPE", "private");
    this.defaultCacheScope =
      cacheScope === "tenant" || cacheScope === "global"
        ? cacheScope
        : "private";
    const allowGlobal = config.get<string | boolean>(
      "ALLOW_GLOBAL_CACHE_SCOPE",
      false,
    );
    this.allowGlobalCacheScope = allowGlobal === true || allowGlobal === "true";
    if (this.defaultCacheScope === "global" && !this.allowGlobalCacheScope) {
      throw new Error(
        "CACHE_SCOPE=global requires ALLOW_GLOBAL_CACHE_SCOPE=true",
      );
    }
    this.maxActiveKeys = this.getPositiveInteger(
      config,
      "API_KEY_MAX_ACTIVE_PER_TENANT",
      10,
    );
    this.creationLimit = this.getPositiveInteger(
      config,
      "API_KEY_CREATE_LIMIT",
      5,
    );
    this.creationWindowSeconds = this.getPositiveInteger(
      config,
      "API_KEY_CREATE_WINDOW_SECONDS",
      3600,
    );
  }

  async list(
    tenantId: string,
    userId: string,
    limit = 100,
  ): Promise<ApiKeyListItem[]> {
    await this.assertCanManageKeys(tenantId, userId);
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 200);
    return this.repository.listByTenant(tenantId, safeLimit);
  }

  async create(
    tenantId: string,
    userId: string,
    input: {
      name: string;
      cacheScope?: "private" | "tenant" | "global";
      expiresAt?: string;
    },
  ): Promise<{ key: string; apiKey: ApiKeyListItem }> {
    await this.assertCanManageKeys(tenantId, userId);

    const cacheScope = input.cacheScope ?? this.defaultCacheScope;
    if (cacheScope === "global" && !this.allowGlobalCacheScope) {
      throw new BadRequestException(
        "Global cache scope is disabled on this deployment",
      );
    }

    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (expiresAt && Number.isNaN(expiresAt.getTime())) {
      throw new BadRequestException("Invalid expiration date");
    }

    if (expiresAt && expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException("API key expiration must be in the future");
    }

    const now = new Date();
    if (
      (await this.repository.countActiveByTenant(tenantId, now)) >=
      this.maxActiveKeys
    ) {
      throw new HttpException(
        `A workspace can have at most ${this.maxActiveKeys} active API keys. Revoke or expire a key before creating another.`,
        HttpStatus.CONFLICT,
      );
    }

    await this.consumeCreationQuota(tenantId);

    const key = `sg_live_${randomBytes(32).toString("base64url")}`;
    const created = await this.repository.create(
      {
        keyHash: this.hashKey(key),
        keyPrefix: key.slice(0, 12),
        name: input.name.trim(),
        cacheScope,
        tenantId,
        createdByUserId: userId,
        expiresAt,
      },
      this.maxActiveKeys,
      now,
    );
    if (!created) {
      throw new HttpException(
        `A workspace can have at most ${this.maxActiveKeys} active API keys. Revoke or expire a key before creating another.`,
        HttpStatus.CONFLICT,
      );
    }

    return { key, apiKey: created };
  }

  async revoke(
    tenantId: string,
    keyId: string,
    userId: string,
  ): Promise<{ message: string }> {
    await this.assertCanManageKeys(tenantId, userId);

    const keyHash = await this.repository.findKeyHash(tenantId, keyId);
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
    if (keyHash) {
      await this.apiKeyCache.invalidate(keyHash);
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

  private async consumeCreationQuota(tenantId: string): Promise<void> {
    const key = `api-key-create:${tenantId}`;
    try {
      const result = await this.redis.incrementWithExpiry(
        key,
        this.creationWindowSeconds,
      );
      if (result.count > this.creationLimit) {
        throw new HttpException(
          "API key creation limit reached. Please try again later.",
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    } catch (error) {
      if (
        error instanceof HttpException &&
        (error.getStatus() === HttpStatus.TOO_MANY_REQUESTS ||
          error.getStatus() === HttpStatus.SERVICE_UNAVAILABLE)
      ) {
        throw error;
      }
      if (this.isProduction) {
        throw new ServiceUnavailableException(
          "API key creation is temporarily unavailable.",
        );
      }
      this.consumeLocalQuota(key);
    }
  }

  private consumeLocalQuota(key: string): void {
    const now = Date.now();
    let quota = this.localQuotas.get(key);
    if (!quota || quota.expiresAt <= now) {
      quota = { count: 0, expiresAt: now + this.creationWindowSeconds * 1000 };
    }
    quota.count += 1;
    this.localQuotas.set(key, quota);
    if (quota.count > this.creationLimit) {
      throw new HttpException(
        "API key creation limit reached. Please try again later.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private getPositiveInteger(
    config: ConfigService,
    name: string,
    fallback: number,
  ): number {
    const value = Number(config.get<string>(name, String(fallback)));
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`${name} must be a positive safe integer`);
    }
    return value;
  }
}
