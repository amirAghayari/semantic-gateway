import { Module } from "@nestjs/common";
import { GatewayController } from "./gateway.controller.js";
import { GatewayService } from "./services/gateway.service.js";
import { PrismaModule } from "../infrastructure/prisma/prisma.module.js";
import { GATEWAY_REPOSITORY } from "./interfaces/gateway.repository.interface.js";
import { PrismaGatewayRepository } from "./repositories/prisma-gateway.repository.js";
import { ApiKeyGuard } from "./guards/api-key.guard.js";
import { RedisModule } from "../infrastructure/redis/redis.module.js";
import { HOT_CACHE } from "./interfaces/hot-cache.interface.js";
import { HotCacheService } from "./cache/hot-cache.service.js";
import { CacheContextService } from "./cache/cache-context.service.js";
import { EmbeddingCacheService } from "./cache/embedding-cache.service.js";
import { RequestLogService } from "./logging/request-log.service.js";
import { GatewayRequestControlService } from "./services/gateway-request-control.service.js";
import { GatewaySideEffectsService } from "./services/gateway-side-effects.service.js";
import { GatewayRequestPreparationService } from "./services/gateway-request-preparation.service.js";
import { MetricsController } from "./metrics/metrics.controller.js";
import { MetricsAuthGuard } from "./metrics/metrics-auth.guard.js";
import { GatewayMetricsService } from "./metrics/gateway-metrics.service.js";
import { ModelPricingService } from "./cost/model-pricing.service.js";
import { PrismaRequestLogRepository } from "./repositories/prisma-request-log.repository.js";
import { REQUEST_LOG_REPOSITORY } from "./interfaces/request-log.repository.interface.js";
import { GatewayProvidersModule } from "./gateway-providers.module.js";
import { ProviderCredentialsModule } from "../provider-credentials/provider-credentials.module.js";
import { API_KEY_AUTH_REPOSITORY } from "./interfaces/api-key-auth.repository.interface.js";
import { PrismaApiKeyAuthRepository } from "./repositories/prisma-api-key-auth.repository.js";

@Module({
  imports: [
    PrismaModule,
    RedisModule,
    GatewayProvidersModule,
    ProviderCredentialsModule,
  ],
  controllers: [GatewayController, MetricsController],
  providers: [
    GatewayService,
    GatewayRequestControlService,
    GatewaySideEffectsService,
    GatewayRequestPreparationService,
    GatewayMetricsService,
    MetricsAuthGuard,
    CacheContextService,
    EmbeddingCacheService,
    ModelPricingService,
    RequestLogService,
    HotCacheService,
    { provide: HOT_CACHE, useExisting: HotCacheService },
    ApiKeyGuard,
    { provide: API_KEY_AUTH_REPOSITORY, useClass: PrismaApiKeyAuthRepository },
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
