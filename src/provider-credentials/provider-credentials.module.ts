import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { PrismaModule } from "../infrastructure/prisma/prisma.module.js";
import { GatewayProvidersModule } from "../gateway/gateway-providers.module.js";
import { CredentialEncryptionService } from "./credential-encryption.service.js";
import { ProviderCredentialsController } from "./provider-credentials.controller.js";
import { TenantProviderCredentialsController } from "./tenant-provider-credentials.controller.js";
import { ProviderCredentialsService } from "./provider-credentials.service.js";

@Module({
  imports: [AuthModule, PrismaModule, GatewayProvidersModule],
  controllers: [
    ProviderCredentialsController,
    TenantProviderCredentialsController,
  ],
  providers: [CredentialEncryptionService, ProviderCredentialsService],
  exports: [ProviderCredentialsService],
})
export class ProviderCredentialsModule {}
