import { Body, Controller, Post, Req, UseGuards } from "@nestjs/common";
import { GatewayQueryDto } from "./dtos/gateway-query.dto.js";
import { GatewayService } from "./gateway.service.js";
import { ApiKeyGuard, type GatewayIdentity } from "./api-key.guard.js";

interface GatewayRequest {
  gatewayIdentity: GatewayIdentity;
}

@Controller("gateway")
@UseGuards(ApiKeyGuard)
export class GatewayController {
  constructor(private readonly gatewayService: GatewayService) {}

  @Post("query")
  processQuery(@Body() body: GatewayQueryDto, @Req() request: GatewayRequest) {
    return this.gatewayService.processRequest(
      body.prompt,
      request.gatewayIdentity,
    );
  }
}
