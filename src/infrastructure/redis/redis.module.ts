import { Module, Global } from "@nestjs/common";
import { RedisService } from "./redis.service.js";
import { ApiKeyCacheService } from "./api-key-cache.service.js";

@Global()
@Module({
  providers: [RedisService, ApiKeyCacheService],
  exports: [RedisService, ApiKeyCacheService],
})
export class RedisModule {}
