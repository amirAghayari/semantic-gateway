import { jest } from "@jest/globals";
import type { ConfigService } from "@nestjs/config";
import type { PinoLogger } from "nestjs-pino";
import { RedisService } from "./redis.service.js";

describe("RedisService", () => {
  it("degrades to a no-op when REDIS_URL is not configured", async () => {
    const logger = {
      setContext: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
    } as unknown as PinoLogger;
    const service = new RedisService(
      { get: () => undefined } as unknown as ConfigService,
      logger,
    );

    expect(logger.setContext).toHaveBeenCalledWith("RedisService");
    await expect(service.get("key")).resolves.toBeNull();
    await expect(service.set("key", "value", 60)).resolves.toBeUndefined();
    await expect(service.delete("key")).resolves.toBeUndefined();
    await expect(service.onModuleDestroy()).resolves.toBeUndefined();
  });
});
