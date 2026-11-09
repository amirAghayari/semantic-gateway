import { Module } from "@nestjs/common";
import { GatewayController } from "./gateway.controller.js";
import { GatewayService } from "./gateway.service.js";
import { PrismaModule } from "../infrastructure/prisma/prisma.module.js";
import { GATEWAY_REPOSITORY } from "./interfaces/gateway.repository.interface.js";
import { PrismaGatewayRepository } from "./repositories/prisma-gateway.repository.js";
import { OpenAiLlmProvider } from "./providers/openai-llm.provider.js";
import { LLM_PROVIDER } from "./interfaces/llm-provider.interface.js";
import { ApiKeyGuard } from "./api-key.guard.js";
import { OpenRouterLlmProvider } from "./providers/openrouter-llm.provider.js";
import { ConfigService } from "@nestjs/config";
import { RedisModule } from "../infrastructure/redis/redis.module.js";
import { HOT_CACHE } from "./interfaces/hot-cache.interface.js";
import { HotCacheService } from "./cache/hot-cache.service.js";
import { CacheContextService } from "./cache/cache-context.service.js";
import { EmbeddingCacheService } from "./cache/embedding-cache.service.js";
import { RequestLogService } from "./logging/request-log.service.js";
import { GatewayRequestControlService } from "./gateway-request-control.service.js";
import { MetricsController } from "./metrics/metrics.controller.js";
import { MetricsAuthGuard } from "./metrics/metrics-auth.guard.js";
import { GatewayMetricsService } from "./metrics/gateway-metrics.service.js";
import { ModelPricingService } from "./cost/model-pricing.service.js";
import { PrismaRequestLogRepository } from "./repositories/prisma-request-log.repository.js";
import { REQUEST_LOG_REPOSITORY } from "./interfaces/request-log.repository.interface.js";

@Module({
  imports: [PrismaModule, RedisModule],
  controllers: [GatewayController, MetricsController],
  providers: [
    GatewayService,
    GatewayRequestControlService,
    GatewayMetricsService,
    MetricsAuthGuard,
    CacheContextService,
    EmbeddingCacheService,
    ModelPricingService,
    RequestLogService,
    HotCacheService,
    { provide: HOT_CACHE, useExisting: HotCacheService },
    ApiKeyGuard,
    {
      provide: LLM_PROVIDER,
      useFactory: (configService: ConfigService) => {
        const providerType = configService
          .get<string>("LLM_PROVIDER", "openai")
          .trim()
          .toLowerCase();
        if (providerType === "openrouter") {
          return new OpenRouterLlmProvider(configService);
        }
        if (providerType === "openai") {
          return new OpenAiLlmProvider(configService);
        }
        throw new Error(
          "LLM_PROVIDER must be configured as either openai or openrouter",
        );
      },
      inject: [ConfigService],
    },
    {
      provide: GATEWAY_REPOSITORY,
      useClass: PrismaGatewayRepository,
    },
    {
      provide: REQUEST_LOG_REPOSITORY,
      useClass: PrismaRequestLogRepository,
    },
  ],
  exports: [GatewayService],
})
export class GatewayModule {}
