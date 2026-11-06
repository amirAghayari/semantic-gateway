import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { ApiKeyManagementController } from "./api-key-management.controller.js";
import { ApiKeyManagementService } from "./api-key-management.service.js";

@Module({
  imports: [AuthModule],
  controllers: [ApiKeyManagementController],
  providers: [ApiKeyManagementService],
})
export class ApiKeysModule {}
