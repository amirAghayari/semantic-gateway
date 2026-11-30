import { HttpException, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { jest } from "@jest/globals";
import { PinoLogger } from "nestjs-pino";
import { GatewayRequestControlService } from "./gateway-request-control.service.js";
import { RedisService } from "../../infrastructure/redis/redis.service.js";

type RedisControlMock = Pick<
  RedisService,
  | "incrementWithExpiry"
  | "acquireSemaphoreSlot"
  | "renewSemaphoreSlot"
  | "releaseSemaphoreSlot"
  | "acquireLock"
  | "releaseLock"
  | "get"
  | "set"
  | "delete"
>;

describe("GatewayRequestControlService", () => {
  const createService = (
    redisOverrides: Partial<{
      [K in keyof RedisControlMock]: jest.MockedFunction<RedisControlMock[K]>;
    }> = {},
    configValues: Record<string, string | number> = {},
  ) => {
    const redis = {
      incrementWithExpiry: jest
        .fn<RedisService["incrementWithExpiry"]>()
        .mockResolvedValue({ count: 1, ttlSeconds: 60 }),
      acquireSemaphoreSlot: jest
        .fn<RedisService["acquireSemaphoreSlot"]>()
        .mockResolvedValue(true),
      renewSemaphoreSlot: jest
        .fn<RedisService["renewSemaphoreSlot"]>()
        .mockResolvedValue(true),
      releaseSemaphoreSlot: jest
        .fn<RedisService["releaseSemaphoreSlot"]>()
        .mockResolvedValue(undefined),
      acquireLock: jest
        .fn<RedisService["acquireLock"]>()
        .mockResolvedValue(true),
      releaseLock: jest
        .fn<RedisService["releaseLock"]>()
        .mockResolvedValue(undefined),
      get: jest.fn<RedisService["get"]>().mockResolvedValue(null),
      set: jest.fn<RedisService["set"]>().mockResolvedValue(undefined),
      delete: jest.fn<RedisService["delete"]>().mockResolvedValue(undefined),
      ...redisOverrides,
    } as RedisControlMock;
    const config = {
      get: (name: string, defaultValue?: string | number) =>
        configValues[name] ?? defaultValue,
    } as ConfigService;
    const logger = {
      setContext: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    } as unknown as PinoLogger;
    return {
      service: new GatewayRequestControlService(redis, config, logger),
      redis,
    };
  };

  it("limits each key and releases its concurrency slot after work", async () => {
    const { service, redis } = createService();
    const work = jest
      .fn<() => Promise<string>>()
      .mockResolvedValue("generated");

    await expect(
      service.execute<string>(
        "key-1",
        "lock-1",
        async () => null,
        async (value) => value,
        work,
      ),
    ).resolves.toBe("generated");

    expect(redis.incrementWithExpiry).toHaveBeenCalledWith("gw:rate:key-1", 60);
    expect(redis.acquireSemaphoreSlot).toHaveBeenCalledWith(
      "gw:concurrency:key-1",
      expect.any(String),
      5,
      180_000,
    );
    expect(redis.releaseSemaphoreSlot).toHaveBeenCalledWith(
      "gw:concurrency:key-1",
      expect.any(String),
    );
    expect(redis.releaseLock).toHaveBeenCalledWith(
      "lock-1",
      expect.any(String),
    );
  });

  it("serves the result populated before the coalescing lock is acquired", async () => {
    const { service, redis } = createService({
      acquireLock: jest
        .fn<RedisService["acquireLock"]>()
        .mockResolvedValue(false),
    });
    const readCache = jest
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce("other request response");
    const work = jest
      .fn<() => Promise<string>>()
      .mockResolvedValue("unexpected");

    await expect(
      service.execute<string>(
        "key-1",
        "lock-1",
        readCache,
        async (value) => value,
        work,
      ),
    ).resolves.toBe("other request response");

    expect(work).not.toHaveBeenCalled();
    expect(redis.acquireLock).not.toHaveBeenCalled();
  });

  it("rejects requests over the configured rate limit", async () => {
    const { service, redis } = createService(
      {
        incrementWithExpiry: jest
          .fn<RedisService["incrementWithExpiry"]>()
          .mockResolvedValue({ count: 2, ttlSeconds: 30 }),
      },
      { GATEWAY_REQUEST_LIMIT: 1 },
    );

    await expect(
      service.execute<string>(
        "key-1",
        "lock-1",
        async () => null,
        async (value) => value,
        async () => "unused",
      ),
    ).rejects.toMatchObject({ status: 429 });
    expect(redis.acquireSemaphoreSlot).not.toHaveBeenCalled();
  });

  it("fails closed when the distributed limiter is unavailable in production", async () => {
    const { service } = createService(
      {
        incrementWithExpiry: jest
          .fn<RedisService["incrementWithExpiry"]>()
          .mockRejectedValue(new ServiceUnavailableException()),
      },
      { NODE_ENV: "production" },
    );

    await expect(
      service.execute<string>(
        "key-1",
        "lock-1",
        async () => null,
        async (value) => value,
        async () => "unused",
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("rejects with 503 when Redis concurrency control is unavailable in production", async () => {
    const { service } = createService(
      {
        acquireSemaphoreSlot: jest
          .fn<RedisService["acquireSemaphoreSlot"]>()
          .mockRejectedValue(new Error("offline")),
      },
      { NODE_ENV: "production" },
    );
    await expect(
      service.execute(
        "key-1",
        "lock-1",
        async () => null,
        async (value) => value,
        async () => "unused",
      ),
    ).rejects.toMatchObject({ status: 503 });
  });

  it("uses process-local quota, concurrency, and uncoalesced work outside production", async () => {
    const { service } = createService(
      {
        incrementWithExpiry: jest
          .fn<RedisService["incrementWithExpiry"]>()
          .mockRejectedValue(new Error("offline")),
        acquireSemaphoreSlot: jest
          .fn<RedisService["acquireSemaphoreSlot"]>()
          .mockRejectedValue(new Error("offline")),
        acquireLock: jest
          .fn<RedisService["acquireLock"]>()
          .mockRejectedValue(new Error("offline")),
      },
      { NODE_ENV: "test" },
    );
    await expect(
      service.execute(
        "key-1",
        "lock-1",
        async () => null,
        async (value) => value,
        async () => "generated",
      ),
    ).resolves.toBe("generated");
  });

  it("writes a short-lived failure marker when the lock holder fails", async () => {
    const { service, redis } = createService();
    const work = jest
      .fn<() => Promise<string>>()
      .mockRejectedValue(new ServiceUnavailableException());

    await expect(
      service.execute<string>(
        "key-1",
        "lock-1",
        async () => null,
        async (value) => value,
        work,
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(redis.set).toHaveBeenCalledWith("gw:fail:lock-1", "1", 5);
  });

  it("fails fast for waiters when a recent failure marker exists", async () => {
    const { service, redis } = createService({
      get: jest.fn<RedisService["get"]>().mockResolvedValue("1"),
    });

    await expect(
      service.execute<string>(
        "key-1",
        "lock-1",
        async () => null,
        async (value) => value,
        async () => "unused",
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(redis.acquireLock).not.toHaveBeenCalled();
  });

  it("fails closed when concurrency is already at its limit", async () => {
    const { service } = createService({
      acquireSemaphoreSlot: jest
        .fn<RedisService["acquireSemaphoreSlot"]>()
        .mockResolvedValue(false),
    });

    await expect(
      service.execute<string>(
        "key-1",
        "lock-1",
        async () => null,
        async (value) => value,
        async () => "unused",
      ),
    ).rejects.toBeInstanceOf(HttpException);
  });
});
