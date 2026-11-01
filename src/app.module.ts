import { Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { LoggerModule } from "nestjs-pino";
import { AppController } from "./app.controller.js";
import { PrismaModule } from "./prisma/prisma.module.js";
import { RedisModule } from "./redis/redis.module.js";
import { GatewayModule } from "./gateway/gateway.module.js";
import { loggerModuleOptions } from "./logger/logger.config.js";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: loggerModuleOptions,
    }),
    PrismaModule,
    RedisModule,
    GatewayModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
