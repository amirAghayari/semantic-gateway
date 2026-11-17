import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { RedisService } from "./redis.service.js";

export interface CachedApiKey {
  id: string;
  userId: string | null;
  tenantId: string | null;
  cacheScope: string;
  expiresAt: string | null;
}

/**
 * Short-lived cache for API key metadata. The gateway authenticates every
 * request, so avoiding a database round-trip on the hot path is important.
 * Revocation deletes the entry immediately; the TTL is a safety net.
 */
@Injectable()
export class ApiKeyCacheService {
  private readonly revokedMarker = "__revoked__";
  private readonly ttlSeconds: number;

  constructor(
    private readonly redis: RedisService,
    config: ConfigService,
  ) {
    const configured = Number(
      config.get<string | number>("API_KEY_CACHE_TTL_SECONDS", 30),
    );
    this.ttlSeconds =
      Number.isSafeInteger(configured) && configured > 0 ? configured : 30;
  }

  async get(keyHash: string): Promise<CachedApiKey | null> {
    const raw = await this.redis.get(this.cacheKey(keyHash));
    if (!raw || raw === this.revokedMarker) return null;

    try {
      const parsed = JSON.parse(raw) as Partial<CachedApiKey>;
      if (
        typeof parsed.id !== "string" ||
        (parsed.userId !== null && typeof parsed.userId !== "string") ||
        (parsed.tenantId !== null && typeof parsed.tenantId !== "string") ||
        typeof parsed.cacheScope !== "string" ||
        (parsed.expiresAt !== null && typeof parsed.expiresAt !== "string")
      ) {
        return null;
      }
      return {
        id: parsed.id,
        userId: parsed.userId ?? null,
        tenantId: parsed.tenantId ?? null,
        cacheScope: parsed.cacheScope,
        expiresAt: parsed.expiresAt ?? null,
      };
    } catch {
      return null;
    }
  }

  async set(keyHash: string, value: CachedApiKey): Promise<void> {
    await this.redis.setIfAbsent(
      this.cacheKey(keyHash),
      JSON.stringify(value),
      this.ttlSeconds,
    );
  }

  async invalidate(keyHash: string): Promise<void> {
    await this.redis.set(
      this.cacheKey(keyHash),
      this.revokedMarker,
      this.ttlSeconds * 2,
    );
  }

  private cacheKey(keyHash: string): string {
    return `apikey:v2:${keyHash}`;
  }
}
