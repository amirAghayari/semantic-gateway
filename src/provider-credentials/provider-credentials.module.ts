import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { PrismaModule } from "../infrastructure/prisma/prisma.module.js";
import { GatewayProvidersModule } from "../gateway/gateway-providers.module.js";

import { ProviderCredentialsController } from "./controllers/provider-credentials.controller.js";
import { TenantProviderCredentialsController } from "./controllers/tenant-provider-credentials.controller.js";

import { PrismaProviderCredentialsRepository } from "./repositories/prisma-provider-credentials.repository.js";
import { PROVIDER_CREDENTIALS_REPOSITORY } from "./interfaces/provider-credentials.repository.interface.js";
import { CredentialEncryptionService } from "./services/credential-encryption.service.js";
import { ProviderCredentialsService } from "./services/provider-credentials.service.js";

@Module({
  imports: [AuthModule, PrismaModule, GatewayProvidersModule],
  controllers: [
    ProviderCredentialsController,
    TenantProviderCredentialsController,
  ],
  providers: [
    CredentialEncryptionService,
    ProviderCredentialsService,
    PrismaProviderCredentialsRepository,
    {
      provide: PROVIDER_CREDENTIALS_REPOSITORY,
      useExisting: PrismaProviderCredentialsRepository,
    },
  ],
  exports: [ProviderCredentialsService],
})
export class ProviderCredentialsModule {}
