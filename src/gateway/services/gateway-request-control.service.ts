// Controls incoming Gateway requests by handling rate limiting,
// concurrency limits, and duplicate request prevention.

// Uses Redis for distributed request coordination
// and local memory as a fallback in non-production environments.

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
import { RedisService } from "../../infrastructure/redis/redis.service.js";
import { GatewayRateLimitException } from "../../common/errors/gateway-rate-limit.exception.js";

interface LocalCounter {
  count: number;
  expiresAt: number;
}

const SEMAPHORE_LEASE_MS = 180_000;
const COALESCING_LOCK_MS = 180_000;
const COALESCING_WAIT_MS = 95_000;
const COALESCING_POLL_MS = 100;
const COALESCING_FAILURE_KEY_PREFIX = "gw:fail:";
const COALESCING_FAILURE_TTL_SECONDS = 5;

@Injectable()
export class GatewayRequestControlService {
  private readonly localRateLimits = new Map<string, LocalCounter>(); //Stores the number of requests for each apiKey
  private readonly localConcurrency = new Map<string, number>(); //Number of requests being processed each apiKey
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
      | "get"
      | "set"
      | "delete"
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
    coalescingKey: string, // Unique key for coalescing duplicate requests (e.g., a hash of the prompt)
    readCachedResponse: () => Promise<string | null>,
    mapCachedResponse: (response: string) => Promise<T>, // Maps the cached response string to the desired return type
    work: () => Promise<T>, // The actual work to be done if no cached response is found
  ): Promise<T> {
    await this.consumeRequestQuota(apiKeyId);
    const releaseConcurrency = await this.acquireConcurrency(apiKeyId);

    try {
      // Recheck the hot cache after taking the concurrency slot. Another request
      // may have populated it while this request was waiting for capacity.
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
      // Release the concurrency slot after processing the request, regardless of success or failure
      await releaseConcurrency();
    }
  }

  // checks if the apiKey has exceeded the request limit within the configured time window. If the limit is exceeded, it throws a GatewayRateLimitException. If Redis is unavailable, it falls back to local in-memory rate limiting for non-production environments.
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

  // Acquires a concurrency slot for the given apiKeyId. If the maximum number of concurrent requests is reached, it throws a GatewayRateLimitException. If Redis is unavailable, it falls back to local in-memory concurrency control for non-production environments. Returns a function that releases the acquired concurrency slot when called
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

      // Renew the lease while work is active so a slow provider call does not
      // let another process incorrectly reuse this concurrency slot.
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

  // Runs the provided work function while ensuring that duplicate requests with the same coalescing key are coalesced. It first attempts to acquire a lock in Redis for the given coalescing key. If the lock is acquired, it checks for a cached response and either returns it or executes the work function. Waiters poll for the cached response, and fail fast if the lock holder recorded a recent failure, until the deadline is reached. If no cached response is found within the deadline, it throws a ServiceUnavailableException.
  private async runCoalesced<T>(
    key: string,
    readCachedResponse: () => Promise<string | null>,
    mapCachedResponse: (response: string) => Promise<T>,
    work: () => Promise<T>,
  ): Promise<T> {
    // Only one request for a given cache key does the expensive embedding / LLM
    // work. Waiters poll the cache and reuse the result when that work completes.
    const token = randomUUID();
    const deadline = Date.now() + COALESCING_WAIT_MS;
    const failureKey = `${COALESCING_FAILURE_KEY_PREFIX}${key}`;

    while (Date.now() < deadline) {
      // Reuse a result that another request already produced.
      const cachedResponse = await readCachedResponse();
      if (cachedResponse !== null) {
        return await mapCachedResponse(cachedResponse);
      }

      // If the request that held the lock just failed, fail fast instead of
      // letting every waiter retry the same provider call.
      if (await this.hasRecentFailure(failureKey)) {
        throw new ServiceUnavailableException(
          "A matching Gateway request failed recently; please retry",
        );
      }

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
          // The cache may have been filled between the caller's first lookup
          // and lock acquisition, so check again before doing duplicate work.
          const cachedResponse = await readCachedResponse();
          if (cachedResponse !== null) {
            return await mapCachedResponse(cachedResponse);
          }
          try {
            const result = await work();
            await this.clearRecentFailure(failureKey);
            return result;
          } catch (error) {
            await this.recordRecentFailure(failureKey);
            throw error;
          }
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

      await new Promise<void>((resolve) =>
        setTimeout(resolve, COALESCING_POLL_MS),
      );
    }

    throw new ServiceUnavailableException(
      "A matching Gateway request is still being processed; please retry",
    );
  }

  private async hasRecentFailure(key: string): Promise<boolean> {
    try {
      return (await this.redis.get(key)) !== null;
    } catch (error) {
      this.logger.warn(
        { err: error, failureKey: key },
        "Could not read Gateway coalescing failure marker",
      );
      return false;
    }
  }

  private async recordRecentFailure(key: string): Promise<void> {
    try {
      await this.redis.set(key, "1", COALESCING_FAILURE_TTL_SECONDS);
    } catch (error) {
      this.logger.warn(
        { err: error, failureKey: key },
        "Could not write Gateway coalescing failure marker",
      );
    }
  }

  private async clearRecentFailure(key: string): Promise<void> {
    try {
      await this.redis.delete(key);
    } catch (error) {
      this.logger.warn(
        { err: error, failureKey: key },
        "Could not clear Gateway coalescing failure marker",
      );
    }
  }

  private consumeLocalQuota(key: string): void {
    // Development fallback is process-local; Redis is required for limits shared
    // across multiple production instances.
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
