import {
  type ExecutionContext,
  HttpException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import type { ConfigService } from "@nestjs/config";
import type { Request, Response } from "express";
import type { RedisService } from "../infrastructure/redis/redis.service.js";
import { AuthRateLimitGuard } from "./auth-rate-limit.guard.js";
import {
  AUTH_RATE_LIMIT_METADATA,
  type AuthRateLimitOptions,
} from "./auth-rate-limit.decorator.js";

describe("AuthRateLimitGuard", () => {
  const handler = () => undefined;
  const policy: AuthRateLimitOptions = { limit: 2, windowSeconds: 60 };
  const incrementWithExpiry = jest.fn<
    RedisService["incrementWithExpiry"]
  >();
  const setHeader = jest.fn<Response["setHeader"]>();
  const request = {
    ip: "192.0.2.1",
    socket: { remoteAddress: "192.0.2.1" },
  } as Request;
  const response = { setHeader } as unknown as Response;
  const context = {
    getHandler: () => handler,
    getClass: () => class AuthController {},
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ExecutionContext;
  const reflector = new Reflector();

  beforeEach(() => {
    jest.clearAllMocks();
    Reflect.defineMetadata(AUTH_RATE_LIMIT_METADATA, policy, handler);
  });

  it("uses the distributed counter and writes rate-limit headers", async () => {
    incrementWithExpiry.mockResolvedValue({ count: 1, ttlSeconds: 60 });
    const guard = createGuard("production");

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(incrementWithExpiry).toHaveBeenCalledWith(
      "auth-rate-limit:AuthController:handler:192.0.2.1",
      60,
    );
    expect(setHeader).toHaveBeenCalledWith("RateLimit-Limit", 2);
    expect(setHeader).toHaveBeenCalledWith("RateLimit-Remaining", 1);
  });

  it("rejects requests over the limit with a retry interval", async () => {
    incrementWithExpiry.mockResolvedValue({ count: 3, ttlSeconds: 24 });
    const guard = createGuard("production");

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      status: 429,
    });
    expect(setHeader).toHaveBeenCalledWith("Retry-After", expect.any(Number));
  });

  it("uses a process-local counter in development when Redis is unavailable", async () => {
    incrementWithExpiry.mockRejectedValue(new Error("Redis unavailable"));
    const guard = createGuard("development");

    await expect(guard.canActivate(context)).resolves.toBe(true);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      HttpException,
    );
  });

  it("fails closed in production when Redis is unavailable", async () => {
    incrementWithExpiry.mockRejectedValue(new Error("Redis unavailable"));
    const guard = createGuard("production");

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  function createGuard(environment: string): AuthRateLimitGuard {
    const config = {
      get: (key: string) => (key === "NODE_ENV" ? environment : undefined),
    } as ConfigService;
    const redis = { incrementWithExpiry } as unknown as RedisService;
    return new AuthRateLimitGuard(reflector, redis, config);
  }
});
