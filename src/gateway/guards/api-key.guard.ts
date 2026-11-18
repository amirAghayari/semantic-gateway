import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { PrismaService } from "../../infrastructure/prisma/prisma.service.js";
import { ApiKeyCacheService } from "../../infrastructure/redis/api-key-cache.service.js";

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
const LAST_USED_TOUCH_INTERVAL_MS = 60_000;
const LAST_USED_TOUCH_MAX_ENTRIES = 10_000;

@Injectable()
export class ApiKeyGuard implements CanActivate {
  // last_used_at is analytics, not authorization. Touch it at most once per
  // minute per key instead of writing on every request.
  private readonly lastTouchedAt = new Map<string, number>();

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

    if (cached.status === "revoked") {
      throw new UnauthorizedException("A valid API key is required");
    }

    if (cached.status === "hit") {
      const apiKey = cached.apiKey;
      if (apiKey.expiresAt) {
        const expiresAt = Date.parse(apiKey.expiresAt);
        if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
          await this.apiKeyCache.invalidate(keyHash);
          throw new UnauthorizedException("A valid API key is required");
        }
      }
      if (!this.isValidIdentity(apiKey)) {
        await this.apiKeyCache.invalidate(keyHash);
        throw new UnauthorizedException("A valid API key is required");
      }
      request.gatewayIdentity = {
        apiKeyId: apiKey.id,
        userId: apiKey.userId,
        tenantId: apiKey.tenantId,
        cacheScope: apiKey.cacheScope,
      };
      this.touchLastUsed(apiKey.id);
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

    if (!apiKey) {
      // Do not cache misses for unknown hashes: arbitrary keys must not be able
      // to fill Redis with negative entries.
      throw new UnauthorizedException("A valid API key is required");
    }

    if (
      !apiKey.isActive ||
      apiKey.revokedAt !== null ||
      (apiKey.expiresAt !== null && apiKey.expiresAt <= new Date())
    ) {
      // Existing but unusable keys are marked so the next request fails fast
      // without another database round-trip.
      await this.apiKeyCache.invalidate(keyHash);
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

    this.touchLastUsed(apiKey.id);
    request.gatewayIdentity = identity;
    return true;
  }

  private touchLastUsed(apiKeyId: string): void {
    const now = Date.now();
    const previous = this.lastTouchedAt.get(apiKeyId) ?? 0;
    if (now - previous < LAST_USED_TOUCH_INTERVAL_MS) return;

    this.lastTouchedAt.set(apiKeyId, now);
    if (this.lastTouchedAt.size > LAST_USED_TOUCH_MAX_ENTRIES) {
      for (const [id, touchedAt] of this.lastTouchedAt) {
        if (now - touchedAt >= LAST_USED_TOUCH_INTERVAL_MS) {
          this.lastTouchedAt.delete(id);
        }
      }
      if (this.lastTouchedAt.size > LAST_USED_TOUCH_MAX_ENTRIES) {
        this.lastTouchedAt.clear();
      }
    }

    void this.prisma.apiKey
      .update({
        where: { id: apiKeyId },
        data: { lastUsedAt: new Date() },
        select: { id: true },
      })
      .catch(() => undefined);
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
