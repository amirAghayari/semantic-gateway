import { ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { jest } from "@jest/globals";
import { PinoLogger } from "nestjs-pino";
import { AppController } from "./app.controller.js";
import type { IDatabaseReadinessRepository } from "./infrastructure/prisma/database-readiness.repository.js";
import { RedisService } from "./infrastructure/redis/redis.service.js";

describe("AppController", () => {
  const createController = (nodeEnv = "development") => {
    const check = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const database = { check } as IDatabaseReadinessRepository;
    const redis = {
      ping: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
    } as unknown as RedisService;
    const config = {
      get: () => nodeEnv,
    } as unknown as ConfigService;
    const logger = {
      setContext: jest.fn(),
      error: jest.fn(),
    } as unknown as PinoLogger;
    return {
      controller: new AppController(database, redis, config, logger),
      redis,
      logger,
      queryRaw: check,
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
    const { controller, redis, logger, queryRaw } =
      createController("production");
    queryRaw.mockRejectedValue(new Error("db offline"));

    await expect(controller.ready()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(redis.ping).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalled();
  });
});
