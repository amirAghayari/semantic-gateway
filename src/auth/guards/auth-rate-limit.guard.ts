import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import type { Request, Response } from "express";
import { RedisService } from "../../infrastructure/redis/redis.service.js";
import {
  AUTH_RATE_LIMIT_METADATA,
  type AuthRateLimitOptions,
} from "../decorators/auth-rate-limit.decorator.js";

interface LocalCounter {
  count: number;
  expiresAt: number;
}

@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  private readonly localCounters = new Map<string, LocalCounter>();
  private localRequests = 0;
  private readonly isProduction: boolean;

  constructor(
    private readonly reflector: Reflector,
    private readonly redis: RedisService,
    config: ConfigService,
  ) {
    this.isProduction = config.get<string>("NODE_ENV") === "production";
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const policy = this.reflector.get<AuthRateLimitOptions>(
      AUTH_RATE_LIMIT_METADATA,
      context.getHandler(),
    );
    if (!policy) return true;

    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    const clientIp = request.ip || request.socket.remoteAddress;
    if (!clientIp) {
      throw new ServiceUnavailableException(
        "Unable to determine the client address for rate limiting",
      );
    }

    const key = `auth-rate-limit:${context.getClass().name}:${context.getHandler().name}:${clientIp}`;
    let result: LocalCounter;
    try {
      const distributed = await this.redis.incrementWithExpiry(
        key,
        policy.windowSeconds,
      );
      result = {
        count: distributed.count,
        expiresAt: Date.now() + distributed.ttlSeconds * 1000,
      };
    } catch (error) {
      if (this.isProduction) {
        if (error instanceof ServiceUnavailableException) throw error;
        throw new ServiceUnavailableException(
          "The distributed rate-limit store is unavailable",
          { cause: error },
        );
      }
      result = this.incrementLocal(key, policy);
    }

    const remainingSeconds = Math.max(
      0,
      Math.ceil((result.expiresAt - Date.now()) / 1000),
    );
    response.setHeader("RateLimit-Limit", policy.limit);
    response.setHeader(
      "RateLimit-Remaining",
      Math.max(0, policy.limit - result.count),
    );
    response.setHeader("RateLimit-Reset", remainingSeconds);

    if (result.count > policy.limit) {
      response.setHeader("Retry-After", remainingSeconds);
      throw new HttpException(
        "Too many requests. Please try again later.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }

  private incrementLocal(
    key: string,
    policy: AuthRateLimitOptions,
  ): LocalCounter {
    const now = Date.now();
    let counter = this.localCounters.get(key);
    if (!counter || counter.expiresAt <= now) {
      counter = {
        count: 0,
        expiresAt: now + policy.windowSeconds * 1000,
      };
    }
    counter.count += 1;
    this.localCounters.set(key, counter);

    this.localRequests += 1;
    if (this.localRequests % 256 === 0 || this.localCounters.size > 10_000) {
      for (const [counterKey, value] of this.localCounters) {
        if (value.expiresAt <= now) this.localCounters.delete(counterKey);
      }
      if (this.localCounters.size > 10_000) this.localCounters.clear();
    }

    return counter;
  }
}
