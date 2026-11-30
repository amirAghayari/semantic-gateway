import { jest } from "@jest/globals";
import type { ConfigService } from "@nestjs/config";
import type { RedisService } from "../../infrastructure/redis/redis.service.js";
import { EmbeddingCacheService } from "./embedding-cache.service.js";

describe("EmbeddingCacheService", () => {
  const createService = (cached: string | null = null) => {
    const redis = {
      get: jest.fn<RedisService["get"]>().mockResolvedValue(cached),
      set: jest.fn<RedisService["set"]>().mockResolvedValue(undefined),
    };
    const config = {
      get: (_name: string, defaultValue?: string | number) => defaultValue,
    } as ConfigService;
    return {
      service: new EmbeddingCacheService(
        redis as unknown as RedisService,
        config,
        { setContext: jest.fn(), warn: jest.fn() } as never,
      ),
      redis,
    };
  };

  it("returns a valid cached embedding without calling the provider", async () => {
    const { service, redis } = createService("[0.1,0.2]");
    const generate = jest.fn<() => Promise<number[]>>();

    await expect(
      service.getOrGenerate("model", "hash", 2, generate),
    ).resolves.toEqual([0.1, 0.2]);
    expect(generate).not.toHaveBeenCalled();
    expect(redis.get).toHaveBeenCalledWith("gw:embedding:model:hash");
  });

  it("regenerates and caches embeddings with the expected dimension", async () => {
    const { service, redis } = createService("[0.1,0.2,0.3]");
    const generate = jest
      .fn<() => Promise<number[]>>()
      .mockResolvedValue([0.4, 0.5]);

    await expect(
      service.getOrGenerate("model", "hash", 2, generate),
    ).resolves.toEqual([0.4, 0.5]);
    expect(generate).toHaveBeenCalled();
    expect(redis.set).toHaveBeenCalledWith(
      "gw:embedding:model:hash",
      JSON.stringify([0.4, 0.5]),
      86400,
    );
  });

  it("generates when Redis read fails and preserves the vector when write fails", async () => {
    const { service, redis } = createService();
    redis.get.mockRejectedValue(new Error("offline"));
    redis.set.mockRejectedValue(new Error("offline"));
    const generate = jest
      .fn<() => Promise<number[]>>()
      .mockResolvedValue([0.4, 0.5]);
    await expect(
      service.getOrGenerate("model", "hash", 2, generate),
    ).resolves.toEqual([0.4, 0.5]);
    expect(generate).toHaveBeenCalledTimes(1);
  });
});
