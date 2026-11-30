import { jest } from "@jest/globals";
import type { RedisService } from "../../infrastructure/redis/redis.service.js";
import { HotCacheService } from "./hot-cache.service.js";

describe("HotCacheService", () => {
  const create = () => {
    const redis = {
      get: jest.fn<RedisService["get"]>().mockResolvedValue(null),
      set: jest.fn<RedisService["set"]>().mockResolvedValue(undefined),
    };
    const logger = { setContext: jest.fn(), warn: jest.fn() };
    const service = new HotCacheService(
      redis as unknown as RedisService,
      logger as never,
    );
    return { service, redis, logger };
  };

  it("treats Redis read errors as cache misses", async () => {
    const { service, redis, logger } = create();
    redis.get.mockRejectedValue(new Error("offline"));
    await expect(service.get("opaque-key")).resolves.toBeNull();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "read",
        capability: "response-cache",
      }),
      "Redis response-cache read failed; treating as cache miss",
    );
  });

  it("preserves successful work when a cache write fails", async () => {
    const { service, redis } = create();
    redis.set.mockRejectedValue(new Error("offline"));
    await expect(
      service.set("opaque-key", "response", 60),
    ).resolves.toBeUndefined();
  });
});
