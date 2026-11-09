import { Logger, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { jest } from "@jest/globals";
import { AppController } from "./app.controller.js";
import { PrismaService } from "./infrastructure/prisma/prisma.service.js";
import { RedisService } from "./infrastructure/redis/redis.service.js";

describe("AppController", () => {
  const createController = (nodeEnv = "development") => {
    const queryRaw = jest
      .fn<() => Promise<unknown>>()
      .mockResolvedValue([{ "?column?": 1 }]);
    const prisma = {
      $queryRaw: queryRaw,
    } as unknown as PrismaService;
    const redis = {
      ping: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
    } as unknown as RedisService;
    const config = {
      get: () => nodeEnv,
    } as unknown as ConfigService;
    return {
      controller: new AppController(prisma, redis, config),
      prisma,
      redis,
      queryRaw,
    };
  };

  it("keeps liveness independent of service dependencies", () => {
    const { controller, queryRaw, redis } = createController();

    expect(controller.live()).toEqual({ status: "ok" });
    expect(queryRaw).not.toHaveBeenCalled();
    expect(redis.ping).not.toHaveBeenCalled();
  });

  it("checks PostgreSQL and Redis readiness in production", async () => {
    const { controller, queryRaw, redis } = createController("production");

    await expect(controller.ready()).resolves.toEqual({ status: "ready" });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(redis.ping).toHaveBeenCalledTimes(1);
  });

  it("returns service unavailable when PostgreSQL is not ready", async () => {
    const { controller, redis, queryRaw } = createController("production");
    queryRaw.mockRejectedValue(new Error("db offline"));
    const errorLogger = jest
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => undefined);

    try {
      await expect(controller.ready()).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(redis.ping).not.toHaveBeenCalled();
    } finally {
      errorLogger.mockRestore();
    }
  });
});
