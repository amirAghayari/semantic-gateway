import { Module } from "@nestjs/common";
import { GatewayController } from "./gateway.controller";
import { GatewayService } from "./gateway.service";
import { PrismaModule } from "../prisma/prisma.module";
import { GATEWAY_REPOSITORY } from "./interfaces/gateway.repository.interface";
import { PrismaGatewayRepository } from "./repositories/prisma-gateway.repository";

@Module({
  imports: [PrismaModule],
  controllers: [GatewayController],
  providers: [
    GatewayService,
    {
      provide: GATEWAY_REPOSITORY,
      useClass: PrismaGatewayRepository,
    },
  ],
  exports: [GatewayService],
})
export class GatewayModule {}
