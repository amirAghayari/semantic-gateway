import { Injectable } from "@nestjs/common";
import { PinoLogger } from "nestjs-pino";
import { RedisService } from "../../infrastructure/redis/redis.service.js";
import type { IHotCache } from "../interfaces/hot-cache.interface.js";

@Injectable()
export class HotCacheService implements IHotCache {
  constructor(
    private readonly redis: RedisService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(HotCacheService.name);
  }

  async get(key: string): Promise<string | null> {
    try {
      return await this.redis.get(key);
    } catch (error) {
      this.logger.warn(
        { err: error, operation: "read", capability: "response-cache" },
        "Redis response-cache read failed; treating as cache miss",
      );
      return null;
    }
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    try {
      await this.redis.set(key, value, ttlSeconds);
    } catch (error) {
      this.logger.warn(
        { err: error, operation: "write", capability: "response-cache" },
        "Redis response-cache write failed; keeping successful response",
      );
    }
  }
}
