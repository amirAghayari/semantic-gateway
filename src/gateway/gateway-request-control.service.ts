import {
  HttpException,
  Inject,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PinoLogger } from "nestjs-pino";
import { randomUUID } from "node:crypto";
import { RedisService } from "../infrastructure/redis/redis.service.js";
import { GatewayRateLimitException } from "../common/errors/gateway-rate-limit.exception.js";

interface LocalCounter {
  count: number;
  expiresAt: number;
}

const SEMAPHORE_LEASE_MS = 180_000;
const COALESCING_LOCK_MS = 180_000;
const COALESCING_WAIT_MS = 95_000;
const COALESCING_POLL_MS = 100;

@Injectable()
export class GatewayRequestControlService {
  private readonly localRateLimits = new Map<string, LocalCounter>();
  private readonly localConcurrency = new Map<string, number>();
  private readonly requestLimit: number;
  private readonly requestWindowSeconds: number;
  private readonly maxConcurrentRequests: number;
  private readonly isProduction: boolean;

  constructor(
    @Inject(RedisService)
    private readonly redis: Pick<
      RedisService,
      | "incrementWithExpiry"
      | "acquireSemaphoreSlot"
      | "renewSemaphoreSlot"
      | "releaseSemaphoreSlot"
      | "acquireLock"
      | "releaseLock"
    >,
    config: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(GatewayRequestControlService.name);
    this.requestLimit = this.getPositiveInteger(
      config,
      "GATEWAY_REQUEST_LIMIT",
      60,
    );
    this.requestWindowSeconds = this.getPositiveInteger(
      config,
      "GATEWAY_REQUEST_WINDOW_SECONDS",
      60,
    );
    this.maxConcurrentRequests = this.getPositiveInteger(
      config,
      "GATEWAY_MAX_CONCURRENT_REQUESTS",
      5,
    );
    this.isProduction = config.get<string>("NODE_ENV") === "production";
  }

  async execute<T>(
    apiKeyId: string,
    coalescingKey: string,
    readCachedResponse: () => Promise<string | null>,
    mapCachedResponse: (response: string) => Promise<T>,
    work: () => Promise<T>,
  ): Promise<T> {
    await this.consumeRequestQuota(apiKeyId);
    const releaseConcurrency = await this.acquireConcurrency(apiKeyId);

    try {
      const cachedResponse = await readCachedResponse();
      if (cachedResponse !== null) {
        return await mapCachedResponse(cachedResponse);
      }

      return await this.runCoalesced(
        coalescingKey,
        readCachedResponse,
        mapCachedResponse,
        work,
      );
    } finally {
      await releaseConcurrency();
    }
  }

  private async consumeRequestQuota(apiKeyId: string): Promise<void> {
    const key = `gw:rate:${apiKeyId}`;
    try {
      const quota = await this.redis.incrementWithExpiry(
        key,
        this.requestWindowSeconds,
      );
      if (quota.count > this.requestLimit) {
        throw new GatewayRateLimitException(
          "Gateway request limit reached. Please try again later.",
          Math.max(1, quota.ttlSeconds),
          this.requestLimit,
          0,
        );
      }
    } catch (error) {
      if (
        error instanceof HttpException &&
        error.getStatus() === HttpStatus.TOO_MANY_REQUESTS
      ) {
        throw error;
      }
      if (this.isProduction) {
        throw new ServiceUnavailableException(
          "Gateway rate limiting is temporarily unavailable",
          { cause: error },
        );
      }
      this.consumeLocalQuota(key);
    }
  }

  private async acquireConcurrency(
    apiKeyId: string,
  ): Promise<() => Promise<void>> {
    const key = `gw:concurrency:${apiKeyId}`;
    const token = randomUUID();
    try {
      const acquired = await this.redis.acquireSemaphoreSlot(
        key,
        token,
        this.maxConcurrentRequests,
        SEMAPHORE_LEASE_MS,
      );
      if (!acquired) {
        throw new GatewayRateLimitException(
          "Gateway concurrency limit reached. Please try again later.",
          1,
          this.maxConcurrentRequests,
          0,
        );
      }

      const renewal = setInterval(
        () => {
          void this.redis
            .renewSemaphoreSlot(key, token, SEMAPHORE_LEASE_MS)
            .catch((error: unknown) =>
              this.logger.error(
                { err: error, apiKeyId },
                "Failed to renew Gateway concurrency lease",
              ),
            );
        },
        Math.floor(SEMAPHORE_LEASE_MS / 3),
      );
      renewal.unref();

      return async () => {
        clearInterval(renewal);
        try {
          await this.redis.releaseSemaphoreSlot(key, token);
        } catch (error) {
          this.logger.error(
            { err: error, apiKeyId },
            "Failed to release Gateway concurrency lease",
          );
        }
      };
    } catch (error) {
      if (
        error instanceof HttpException &&
        error.getStatus() === HttpStatus.TOO_MANY_REQUESTS
      ) {
        throw error;
      }
      if (this.isProduction) {
        throw new ServiceUnavailableException(
          "Gateway concurrency control is temporarily unavailable",
          { cause: error },
        );
      }
      return this.acquireLocalConcurrency(apiKeyId);
    }
  }

  private async runCoalesced<T>(
    key: string,
    readCachedResponse: () => Promise<string | null>,
    mapCachedResponse: (response: string) => Promise<T>,
    work: () => Promise<T>,
  ): Promise<T> {
    const token = randomUUID();
    const deadline = Date.now() + COALESCING_WAIT_MS;

    while (Date.now() < deadline) {
      let acquired: boolean;
      try {
        acquired = await this.redis.acquireLock(key, token, COALESCING_LOCK_MS);
      } catch (error) {
        if (this.isProduction) {
          throw new ServiceUnavailableException(
            "Gateway request coordination is temporarily unavailable",
            { cause: error },
          );
        }
        this.logger.warn(
          { err: error },
          "Redis coordination unavailable; processing without coalescing",
        );
        return work();
      }

      if (acquired) {
        try {
          const cachedResponse = await readCachedResponse();
          if (cachedResponse !== null) {
            return await mapCachedResponse(cachedResponse);
          }
          return await work();
        } finally {
          try {
            await this.redis.releaseLock(key, token);
          } catch (error) {
            this.logger.error(
              { err: error, coalescingKey: key },
              "Failed to release Gateway coalescing lock",
            );
          }
        }
      }

      const cachedResponse = await readCachedResponse();
      if (cachedResponse !== null) {
        return mapCachedResponse(cachedResponse);
      }
      await new Promise<void>((resolve) =>
        setTimeout(resolve, COALESCING_POLL_MS),
      );
    }

    throw new ServiceUnavailableException(
      "A matching Gateway request is still being processed; please retry",
    );
  }

  private consumeLocalQuota(key: string): void {
    const now = Date.now();
    let quota = this.localRateLimits.get(key);
    if (!quota || quota.expiresAt <= now) {
      quota = {
        count: 0,
        expiresAt: now + this.requestWindowSeconds * 1000,
      };
    }
    quota.count += 1;
    this.localRateLimits.set(key, quota);

    if (quota.count > this.requestLimit) {
      throw new GatewayRateLimitException(
        "Gateway request limit reached. Please try again later.",
        Math.max(1, Math.ceil((quota.expiresAt - now) / 1000)),
        this.requestLimit,
        0,
      );
    }

    if (this.localRateLimits.size > 10_000) {
      for (const [counterKey, value] of this.localRateLimits) {
        if (value.expiresAt <= now) this.localRateLimits.delete(counterKey);
      }
    }
  }

  private acquireLocalConcurrency(apiKeyId: string): () => Promise<void> {
    const active = this.localConcurrency.get(apiKeyId) ?? 0;
    if (active >= this.maxConcurrentRequests) {
      throw new GatewayRateLimitException(
        "Gateway concurrency limit reached. Please try again later.",
        1,
        this.maxConcurrentRequests,
        0,
      );
    }
    this.localConcurrency.set(apiKeyId, active + 1);
    return async () => {
      const current = this.localConcurrency.get(apiKeyId) ?? 0;
      if (current <= 1) this.localConcurrency.delete(apiKeyId);
      else this.localConcurrency.set(apiKeyId, current - 1);
    };
  }

  private getPositiveInteger(
    config: ConfigService,
    name: string,
    fallback: number,
  ): number {
    const value = Number(config.get<string | number>(name, fallback));
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`${name} must be a positive safe integer`);
    }
    return value;
  }
}
