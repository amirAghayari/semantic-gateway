import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PinoLogger } from "nestjs-pino";
import Redis from "ioredis";

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private client: Redis | null = null;
  private isEnabled = false;
  private readonly incrementWithExpiryScript = `
    local count = redis.call("INCR", KEYS[1])
    if count == 1 then
      redis.call("EXPIRE", KEYS[1], ARGV[1])
    end
    return { count, redis.call("TTL", KEYS[1]) }
  `;
  private readonly acquireSemaphoreScript = `
    redis.call("ZREMRANGEBYSCORE", KEYS[1], "-inf", ARGV[1])
    if redis.call("ZCARD", KEYS[1]) >= tonumber(ARGV[4]) then
      return 0
    end
    redis.call("ZADD", KEYS[1], ARGV[2], ARGV[3])
    redis.call("PEXPIRE", KEYS[1], ARGV[5])
    return 1
  `;
  private readonly renewSemaphoreScript = `
    if redis.call("ZSCORE", KEYS[1], ARGV[1]) then
      redis.call("ZADD", KEYS[1], ARGV[2], ARGV[1])
      redis.call("PEXPIRE", KEYS[1], ARGV[3])
      return 1
    end
    return 0
  `;
  private readonly releaseSemaphoreScript = `
    redis.call("ZREM", KEYS[1], ARGV[1])
    if redis.call("ZCARD", KEYS[1]) == 0 then
      redis.call("DEL", KEYS[1])
    end
    return 1
  `;
  private readonly releaseLockScript = `
    if redis.call("GET", KEYS[1]) == ARGV[1] then
      return redis.call("DEL", KEYS[1])
    end
    return 0
  `;

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(RedisService.name);
    const redisUrl = this.configService.get<string>("REDIS_URL");
    if (redisUrl) {
      this.client = new Redis(redisUrl, {
        lazyConnect: true,
        connectTimeout: 1_000,
        enableOfflineQueue: false,
        maxRetriesPerRequest: 1,
        retryStrategy: (times) => Math.min(times * 100, 2000),
      });
      this.client.on("ready", () => {
        this.isEnabled = true;
        this.logger.info("Redis connection is ready");
      });
      this.client.on("close", () => {
        this.isEnabled = false;
      });
      this.client.on("error", (error) => {
        this.logger.warn(`Redis connection error: ${error.message}`);
      });
    }
  }

  async onModuleInit() {
    if (!this.client) return;
    try {
      await this.client.connect();
      this.isEnabled = this.client.status === "ready";
    } catch (error) {
      this.logger.warn(
        `Failed to connect to Redis: ${error instanceof Error ? error.message : String(error)}. Hot cache bypassed.`,
      );
      this.isEnabled = false;
    }
  }

  async onModuleDestroy() {
    if (this.client && this.client.status !== "end") {
      if (this.client.status === "ready") {
        await this.client.quit();
      } else {
        this.client.disconnect();
      }
    }
  }

  async get(key: string): Promise<string | null> {
    if (!this.isEnabled || !this.client || this.client.status !== "ready")
      return null;
    try {
      return await this.client.get(key);
    } catch (error) {
      this.logger.warn(
        `Redis GET error: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  async ping(): Promise<void> {
    const response = await this.getReadyClient().ping();
    if (response !== "PONG") {
      throw new ServiceUnavailableException("Redis health check failed");
    }
  }

  async set(key: string, value: string, ttlSeconds = 3600): Promise<void> {
    if (!this.isEnabled || !this.client || this.client.status !== "ready")
      return;
    if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0) return;
    try {
      await this.client.set(key, value, "EX", ttlSeconds);
    } catch (error) {
      this.logger.warn(
        `Redis SET error: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * برخلاف set که مقدار کلید موجود را جایگزین می‌کند، این متد با شرط NX فقط
   * وقتی کلید وجود ندارد آن را می‌سازد؛ شرط و نوشتن به‌صورت اتمیک انجام می‌شوند.
   */
  async setIfAbsent(
    key: string,
    value: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0) return false;
    if (!this.isEnabled || !this.client || this.client.status !== "ready") {
      return false;
    }
    try {
      return (
        (await this.client.set(key, value, "EX", ttlSeconds, "NX")) === "OK"
      );
    } catch (error) {
      this.logger.warn(
        `Redis SET NX error: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  async delete(key: string): Promise<void> {
    if (!this.isEnabled || !this.client || this.client.status !== "ready")
      return;
    try {
      await this.client.del(key);
    } catch (error) {
      this.logger.warn(
        `Redis DEL error: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async incrementWithExpiry(
    key: string,
    ttlSeconds: number,
  ): Promise<{ count: number; ttlSeconds: number }> {
    if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0) {
      throw new RangeError("ttlSeconds must be a positive safe integer");
    }
    if (!this.isEnabled || !this.client || this.client.status !== "ready") {
      throw new ServiceUnavailableException(
        "The distributed rate-limit store is unavailable",
      );
    }

    try {
      const result = await this.client.eval(
        this.incrementWithExpiryScript,
        1,
        key,
        ttlSeconds,
      );
      if (!Array.isArray(result) || result.length !== 2) {
        throw new Error("Unexpected Redis rate-limit response");
      }

      const [count, remainingTtl] = result.map(Number);
      if (
        !Number.isSafeInteger(count) ||
        !Number.isSafeInteger(remainingTtl) ||
        count < 1 ||
        remainingTtl < 0
      ) {
        throw new Error("Invalid Redis rate-limit response");
      }

      return { count, ttlSeconds: remainingTtl };
    } catch (error) {
      this.logger.warn(
        `Redis rate-limit error: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new ServiceUnavailableException(
        "The distributed rate-limit store is unavailable",
      );
    }
  }

  async acquireSemaphoreSlot(
    key: string,
    token: string,
    limit: number,
    leaseMs: number,
  ): Promise<boolean> {
    this.assertPositiveInteger(limit, "limit");
    this.assertPositiveInteger(leaseMs, "leaseMs");
    const client = this.getReadyClient();
    try {
      const acquired = await client.eval(
        this.acquireSemaphoreScript,
        1,
        key,
        Date.now(),
        Date.now() + leaseMs,
        token,
        limit,
        leaseMs,
      );
      if (acquired !== 0 && acquired !== 1) {
        throw new Error("Unexpected Redis semaphore response");
      }
      return acquired === 1;
    } catch (error) {
      this.logRedisFailure("semaphore acquire", error);
      throw new ServiceUnavailableException(
        "Distributed Gateway concurrency control is unavailable",
      );
    }
  }

  async renewSemaphoreSlot(
    key: string,
    token: string,
    leaseMs: number,
  ): Promise<boolean> {
    this.assertPositiveInteger(leaseMs, "leaseMs");
    const client = this.getReadyClient();
    try {
      const renewed = await client.eval(
        this.renewSemaphoreScript,
        1,
        key,
        token,
        Date.now() + leaseMs,
        leaseMs,
      );
      return renewed === 1;
    } catch (error) {
      this.logRedisFailure("semaphore renew", error);
      throw new ServiceUnavailableException(
        "Distributed Gateway concurrency control is unavailable",
      );
    }
  }

  async releaseSemaphoreSlot(key: string, token: string): Promise<void> {
    const client = this.getReadyClient();
    try {
      await client.eval(this.releaseSemaphoreScript, 1, key, token);
    } catch (error) {
      this.logRedisFailure("semaphore release", error);
      throw new ServiceUnavailableException(
        "Distributed Gateway concurrency control is unavailable",
      );
    }
  }

  async acquireLock(
    key: string,
    token: string,
    leaseMs: number,
  ): Promise<boolean> {
    this.assertPositiveInteger(leaseMs, "leaseMs");
    const client = this.getReadyClient();
    try {
      return (await client.set(key, token, "PX", leaseMs, "NX")) === "OK";
    } catch (error) {
      this.logRedisFailure("lock acquire", error);
      throw new ServiceUnavailableException(
        "Distributed Gateway request coordination is unavailable",
      );
    }
  }

  async releaseLock(key: string, token: string): Promise<void> {
    const client = this.getReadyClient();
    try {
      await client.eval(this.releaseLockScript, 1, key, token);
    } catch (error) {
      this.logRedisFailure("lock release", error);
      throw new ServiceUnavailableException(
        "Distributed Gateway request coordination is unavailable",
      );
    }
  }

  private getReadyClient(): Redis {
    if (!this.isEnabled || !this.client || this.client.status !== "ready") {
      throw new ServiceUnavailableException(
        "The distributed Redis store is unavailable",
      );
    }
    return this.client;
  }

  private assertPositiveInteger(value: number, name: string): void {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new RangeError(`${name} must be a positive safe integer`);
    }
  }

  private logRedisFailure(operation: string, error: unknown): void {
    this.logger.warn(
      `Redis ${operation} error: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
