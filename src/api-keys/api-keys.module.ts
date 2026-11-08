import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { ApiKeyManagementController } from "./api-key-management.controller.js";
import { ApiKeyManagementService } from "./api-key-management.service.js";
import { PrismaModule } from "../infrastructure/prisma/prisma.module.js";
import { PrismaApiKeyManagementRepository } from "./repositories/prisma-api-key-management.repository.js";
import { API_KEY_MANAGEMENT_REPOSITORY } from "./interfaces/api-key-management.repository.interface.js";
import { RedisModule } from "../infrastructure/redis/redis.module.js";

@Module({
  imports: [AuthModule, PrismaModule, RedisModule],
  controllers: [ApiKeyManagementController],
  providers: [
    ApiKeyManagementService,
    PrismaApiKeyManagementRepository,
    {
      provide: API_KEY_MANAGEMENT_REPOSITORY,
      useExisting: PrismaApiKeyManagementRepository,
    },
  ],
})
export class ApiKeysModule {}
