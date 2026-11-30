import { jest } from "@jest/globals";
import type { RedisService } from "../../infrastructure/redis/redis.service.js";
import { HotCacheService } from "./hot-cache.service.js";

describe("HotCacheService", () => {
  const create = () => {
    const redis = {
      get: jest.fn<RedisService["get"]>().mockResolvedValue(null),
      set: jest.fn<RedisService["set"]>().mockResolvedValue(undefined),
    };
    const service = new HotCacheService(redis as unknown as RedisService, {
      setContext: jest.fn(), warn: jest.fn(),
    } as never);
    return { service, redis };
  };

  it("treats Redis read errors as cache misses", async () => {
    const { service, redis } = create();
    redis.get.mockRejectedValue(new Error("offline"));
    await expect(service.get("opaque-key")).resolves.toBeNull();
  });

  it("preserves successful work when a cache write fails", async () => {
    const { service, redis } = create();
    redis.set.mockRejectedValue(new Error("offline"));
    await expect(service.set("opaque-key", "response", 60)).resolves.toBeUndefined();
  });
});
