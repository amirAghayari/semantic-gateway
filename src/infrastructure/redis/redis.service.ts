import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import Redis from "ioredis";

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private client: Redis | null = null;
  private isEnabled = false;
  private readonly incrementWithExpiryScript = `
    local count = redis.call("INCR", KEYS[1])
    if count == 1 then
      redis.call("EXPIRE", KEYS[1], ARGV[1])
    end
    return { count, redis.call("TTL", KEYS[1]) }
  `;

  constructor(private readonly configService: ConfigService) {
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
        this.logger.log("Redis connection is ready");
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
    if (!this.isEnabled || !this.client || this.client.status !== "ready") return null;
    try {
      return await this.client.get(key);
    } catch (error) {
      this.logger.warn(
        `Redis GET error: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  async set(key: string, value: string, ttlSeconds = 3600): Promise<void> {
    if (!this.isEnabled || !this.client || this.client.status !== "ready") return;
    if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0) return;
    try {
      await this.client.set(key, value, "EX", ttlSeconds);
    } catch (error) {
      this.logger.warn(
        `Redis SET error: ${error instanceof Error ? error.message : String(error)}`,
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
}
