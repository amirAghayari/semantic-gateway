import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { ApiKeyCacheService } from "../infrastructure/redis/api-key-cache.service.js";

export type CacheScopeType = "private" | "tenant" | "global";

export interface GatewayIdentity {
  apiKeyId: string;
  userId: string | null;
  tenantId: string | null;
  cacheScope: CacheScopeType;
}

interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  gatewayIdentity?: GatewayIdentity;
}

const CACHE_SCOPES = new Set<CacheScopeType>(["private", "tenant", "global"]);

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly apiKeyCache: ApiKeyCacheService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const providedKey = request.headers["x-api-key"];

    if (typeof providedKey !== "string" || providedKey.length < 32) {
      throw new UnauthorizedException("A valid API key is required");
    }

    const keyHash = createHash("sha256").update(providedKey).digest("hex");
    const cached = await this.apiKeyCache.get(keyHash);

    if (cached) {
      if (cached.expiresAt) {
        const expiresAt = Date.parse(cached.expiresAt);
        if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
          await this.apiKeyCache.invalidate(keyHash);
          throw new UnauthorizedException("A valid API key is required");
        }
      }
      if (!this.isValidIdentity(cached)) {
        await this.apiKeyCache.invalidate(keyHash);
        throw new UnauthorizedException("A valid API key is required");
      }
      request.gatewayIdentity = {
        apiKeyId: cached.id,
        userId: cached.userId,
        tenantId: cached.tenantId,
        cacheScope: cached.cacheScope,
      };
      return true;
    }

    const apiKey = await this.prisma.apiKey.findUnique({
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

    if (
      !apiKey?.isActive ||
      apiKey.revokedAt !== null ||
      (apiKey.expiresAt !== null && apiKey.expiresAt <= new Date())
    ) {
      throw new UnauthorizedException("A valid API key is required");
    }

    const identity: GatewayIdentity = {
      apiKeyId: apiKey.id,
      userId: apiKey.createdByUserId,
      tenantId: apiKey.tenantId,
      cacheScope: apiKey.cacheScope as CacheScopeType,
    };
    if (!this.isValidIdentity(identity)) {
      throw new UnauthorizedException("A valid API key is required");
    }

    await this.apiKeyCache.set(keyHash, {
      id: apiKey.id,
      userId: identity.userId,
      tenantId: apiKey.tenantId,
      cacheScope: identity.cacheScope,
      expiresAt: apiKey.expiresAt?.toISOString() ?? null,
    });

    void this.prisma.apiKey
      .update({
        where: { id: apiKey.id },
        data: { lastUsedAt: new Date() },
        select: { id: true },
      })
      .catch(() => undefined);

    request.gatewayIdentity = identity;
    return true;
  }

  private isValidIdentity(identity: {
    tenantId: string | null;
    cacheScope: string;
  }): identity is { tenantId: string | null; cacheScope: CacheScopeType } {
    if (!CACHE_SCOPES.has(identity.cacheScope as CacheScopeType)) {
      return false;
    }
    if (identity.cacheScope === "tenant" && !identity.tenantId) {
      return false;
    }
    return true;
  }
}
