import { jest } from "@jest/globals";
import type { ConfigService } from "@nestjs/config";
import type { RedisService } from "./redis.service.js";
import { ApiKeyCacheService } from "./api-key-cache.service.js";

describe("ApiKeyCacheService", () => {
  const createService = (getValue: string | null = null) => {
    const redis = {
      get: jest.fn<RedisService["get"]>().mockResolvedValue(getValue),
      set: jest.fn<RedisService["set"]>().mockResolvedValue(undefined),
      setIfAbsent: jest
        .fn<RedisService["setIfAbsent"]>()
        .mockResolvedValue(true),
      delete: jest.fn<RedisService["delete"]>().mockResolvedValue(undefined),
    };
    const config = {
      get: (_name: string, defaultValue?: string | number) => defaultValue,
    } as ConfigService;
    return {
      service: new ApiKeyCacheService(redis as unknown as RedisService, config),
      redis,
    };
  };

  it("round-trips cached key metadata through Redis", async () => {
    const { service, redis } = createService();
    const value = {
      id: "key-id",
      userId: "user-id",
      tenantId: "tenant-id",
      cacheScope: "tenant",
      expiresAt: null,
    };

    await service.set("hash", value);

    expect(redis.setIfAbsent).toHaveBeenCalledWith(
      "apikey:v2:hash",
      JSON.stringify(value),
      30,
    );
  });

  it("reports missing entries as a miss", async () => {
    await expect(createService(null).service.get("hash")).resolves.toEqual({
      status: "miss",
    });
    await expect(
      createService("not-json").service.get("hash"),
    ).resolves.toEqual({ status: "miss" });
  });

  it("reports revocation markers as revoked without a database fallback", async () => {
    await expect(
      createService("__revoked__").service.get("hash"),
    ).resolves.toEqual({ status: "revoked" });
  });

  it("returns hit metadata for valid entries", async () => {
    const value = {
      id: "key-id",
      userId: null,
      tenantId: null,
      cacheScope: "private",
      expiresAt: null,
    };

    await expect(
      createService(JSON.stringify(value)).service.get("hash"),
    ).resolves.toEqual({ status: "hit", apiKey: value });
  });

  it("invalidates entries by key hash", async () => {
    const { service, redis } = createService();

    await service.invalidate("hash");

    expect(redis.set).toHaveBeenCalledWith("apikey:v2:hash", "__revoked__", 60);
  });
});
