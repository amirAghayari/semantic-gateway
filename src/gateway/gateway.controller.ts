import { Body, Controller, Post } from "@nestjs/common";
import { GatewayQueryDto } from "./dtos/gateway-query.dto.js";
import { GatewayService } from "./gateway.service.js";

@Controller("gateway")
export class GatewayController {
  constructor(private readonly gatewayService: GatewayService) {}

  @Post("query")
  processQuery(@Body() body: GatewayQueryDto) {
    return this.gatewayService.processRequest(body.prompt, body.apiKeyId);
  }
}
