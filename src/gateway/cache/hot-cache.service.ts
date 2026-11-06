import { Injectable } from "@nestjs/common";
import { RedisService } from "../../infrastructure/redis/redis.service.js";
import type { IHotCache } from "../interfaces/hot-cache.interface.js";

@Injectable()
export class HotCacheService implements IHotCache {
  constructor(private readonly redis: RedisService) {}

  get(key: string): Promise<string | null> {
    return this.redis.get(key);
  }

  set(key: string, value: string, ttlSeconds: number): Promise<void> {
    return this.redis.set(key, value, ttlSeconds);
  }
}
