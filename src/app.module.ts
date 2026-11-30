import { Module } from "@nestjs/common";
import { APP_FILTER, APP_INTERCEPTOR } from "@nestjs/core";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { LoggerModule } from "nestjs-pino";
import { AppController } from "./app.controller.js";
import { PrismaModule } from "./infrastructure/prisma/prisma.module.js";
import { GatewayModule } from "./gateway/gateway.module.js";
import { loggerModuleOptions } from "./logger/logger.config.js";
import { ApiExceptionFilter } from "./common/filters/api-exception.filter.js";
import { ApiResponseInterceptor } from "./common/interceptors/api-response.interceptor.js";
import { DataRetentionService } from "./infrastructure/prisma/data-retention.service.js";
import { RedisModule } from "./infrastructure/redis/redis.module.js";
import { AuthModule } from "./auth/auth.module.js";
import { ApiKeysModule } from "./api-keys/api-keys.module.js";
import { ProviderCredentialsModule } from "./provider-credentials/provider-credentials.module.js";
import { validateEnvironment } from "./config/env.validation.js";
import {
  DATABASE_READINESS_REPOSITORY,
  PrismaDatabaseReadinessRepository,
} from "./infrastructure/prisma/database-readiness.repository.js";
import {
  DATA_RETENTION_REPOSITORY,
  PrismaDataRetentionRepository,
} from "./infrastructure/prisma/data-retention.repository.js";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: loggerModuleOptions,
    }),
    PrismaModule,
    RedisModule,
    AuthModule,
    ApiKeysModule,
    ProviderCredentialsModule,
    GatewayModule,
  ],
  controllers: [AppController],
  providers: [
    {
      provide: DATABASE_READINESS_REPOSITORY,
      useClass: PrismaDatabaseReadinessRepository,
    },
    {
      provide: DATA_RETENTION_REPOSITORY,
      useClass: PrismaDataRetentionRepository,
    },
    { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    DataRetentionService,
  ],
})
export class AppModule {}
