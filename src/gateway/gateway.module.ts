import { Module } from "@nestjs/common";
import { GatewayController } from "./gateway.controller";
import { GatewayService } from "./gateway.service";
import { PrismaModule } from "../infrastructure/prisma/prisma.module";
import { GATEWAY_REPOSITORY } from "./interfaces/gateway.repository.interface";
import { PrismaGatewayRepository } from "./repositories/prisma-gateway.repository";
import { OpenAiLlmProvider } from "./providers/openai-llm.provider.js";
import { LLM_PROVIDER } from "./interfaces/llm-provider.interface.js";
import { ApiKeyGuard } from "./api-key.guard.js";
import { OpenRouterLlmProvider } from "./providers/openrouter-llm.provider";
import { ConfigService } from "@nestjs/config";
import { RedisModule } from "../infrastructure/redis/redis.module";
import { HOT_CACHE } from "./interfaces/hot-cache.interface.js";
import { HotCacheService } from "./cache/hot-cache.service.js";
import { CacheContextService } from "./cache/cache-context.service.js";
import { RequestLogService } from "./logging/request-log.service.js";

@Module({
  imports: [PrismaModule, RedisModule],
  controllers: [GatewayController],
  providers: [
    GatewayService,
    CacheContextService,
    RequestLogService,
    HotCacheService,
    { provide: HOT_CACHE, useExisting: HotCacheService },
    ApiKeyGuard,
    {
      provide: LLM_PROVIDER,
      useFactory: (configService) => {
        const providerType = configService
          .get("LLM_PROVIDER", "openai")
          .trim()
          .toLowerCase();
        if (providerType === "openrouter") {
          return new OpenRouterLlmProvider(configService);
        }
        return new OpenAiLlmProvider(configService);
      },
      inject: [ConfigService],
    },
    {
      provide: GATEWAY_REPOSITORY,
      useClass: PrismaGatewayRepository,
    },
  ],
  exports: [GatewayService],
})
export class GatewayModule {}
