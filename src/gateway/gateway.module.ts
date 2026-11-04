import { Module } from "@nestjs/common";
import { GatewayController } from "./gateway.controller";
import { GatewayService } from "./gateway.service";
import { PrismaModule } from "../prisma/prisma.module";
import { GATEWAY_REPOSITORY } from "./interfaces/gateway.repository.interface";
import { PrismaGatewayRepository } from "./repositories/prisma-gateway.repository";
import { OpenAiLlmProvider } from "./providers/openai-llm.provider.js";
import { LLM_PROVIDER } from "./interfaces/llm-provider.interface.js";
import { ApiKeyGuard } from "./api-key.guard.js";

@Module({
  imports: [PrismaModule],
  controllers: [GatewayController],
  providers: [
    GatewayService,
    ApiKeyGuard,
    { provide: LLM_PROVIDER, useClass: OpenAiLlmProvider },
    {
      provide: GATEWAY_REPOSITORY,
      useClass: PrismaGatewayRepository,
    },
  ],
  exports: [GatewayService],
})
export class GatewayModule {}
